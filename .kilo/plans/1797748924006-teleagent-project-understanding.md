# TeleAgent — Staged Implementation Plan (Revised)

**Goal:** Make the bulk campaign engine production-reliable per the hard requirements: (1) no 20s delay — next call starts immediately after DB persistence verification, (2) concurrency-safe, durable per-call finalization idempotency, (3) cumulative interest scoring — no_response never reduces score, not_interested can zero it, (4) preserve BulkCall embedded `phoneNumbers[]` architecture, (5) fix browser customer-ID handling with existence verification, (6) trace transcript end-to-end before fixing (no audio changes), (7) add meaningful automated tests using `node:test`, (8) preserve existing working functionality.

**Constraints:** No source-code changes yet. No real Exotel calls, no DB migrations, no deployment, no Git commits. Tests use `node:test` (no Jest). Language/prompting/audio architecture must NOT change. `BulkCallRecipient`/`BulkCallAttempt` remain defined but unused; embedded `phoneNumbers[]` preserved.

**Plan file:** `.kilo\plans\1797748924006-teleagent-project-understanding.md`

---

## Cross-stage decisions

- **No delay between recipients:** `bulkCallProcessor.js` `processBulkCall` loop already calls `processSingleCall` back-to-back after `verifyFinalizedCallPersistence`. `gapBetweenCallsMs` (default 20000) exists only in config and is never enforced in the loop. We will NOT add a `sleep`. Persistence verification is the sole gate.
- **BulkCall embedded `phoneNumbers[]` stays.** Separate recipient/attempt models are not wired in and will NOT be introduced. Document this decision.
- **Tests:** offline pure-unit tests + service tests against a separate test DB (`MONGODB_URI_TEST`, no migration of dev/prod DB). Exotel initiation stubbed/mocked — no real calls.
- **Runner:** `npm test` / `npm run test:all` (`node --test`).

---

## Stage 1 — Durable, concurrency-safe per-call customer finalization

**Files involved:**
- `backend/models/Call.js` — add `finalizationClaimed` (boolean, default false), `finalizationClaimedAt` (Date, default null), `customerProjectionApplied` (boolean, default false)
- `backend/models/Customer.js` — add `projectedCallIds` ([String], default [])
- `backend/services/call/callFinalizer.js` — `finalizeCall`, `updateCustomerAfterFinalization`
- `backend/services/customerService.js` — `updateCustomerAfterCall`

**MongoDB deployment check (inspected):**
- `backend/database/connection.js`: `mongoose.connect` with `retryWrites: true`, `retryReads: true`, no `replicaSet`, no `startSession`, no transaction configuration
- No existing code uses `startSession`, `transaction`, or `withTransaction`
- Multi-document transactions require MongoDB replica set or sharded cluster (4.0+) — cannot assume support
- Primary design uses single-document atomic conditional updates (compare-and-set), which works on standalone MongoDB

**Concern 1 — projectedCallIds growth (evaluated options):**

| Option | Pros | Cons | Verdict |
|--------|------|------|---------|
| A. `projectedCallIds` on Customer (additive field) | Simplest, one field, standalone-compatible, atomic with `$addToSet` | Unbounded growth per customer | RECOMMENDED — growth is negligible (<1000 calls/customer ≈ 25KB, far under 16MB). Document risk; add trimming later if needed. |
| B. Separate idempotency collection with TTL index | Automatic cleanup, bounded | New collection/model, more moving parts, cross-document coordination needed | Over-engineered for current scale |
| C. Derive from Call collection only | No Customer schema change | Cannot atomically link counter increment + per-callId marker without transactions | Not safe under crash |

Decision: Option A — `projectedCallIds` on Customer, additive field, no trimming initially. Document the 16MB risk and add `$slice`/`$pop` trimming as a future optimization if a customer approaches very high call volumes.

**Concern 2 — Finalization ownership/lease:**

Add two non-enum claim fields to Call (no new `summaryStatus` values):
- `finalizationClaimed: boolean` (default false) — atomic ownership claim
- `finalizationClaimedAt: Date` (default null) — lease timestamp
- `customerProjectionApplied: boolean` (default false) — counters-applied marker

Lease TTL: 30 seconds. A process that claims but crashes releases the lease automatically via expiration.

**Durable per-call customer-projection mechanism:**

The Call record is the finalization state machine. `summaryStatus` transitions stay `pending` → `completed` (or `failed`). Claim/lease fields are separate, non-enum fields.

**What will change:**

1. `backend/models/Call.js`: add three fields
   ```js
   finalizationClaimed: { type: Boolean, default: false },
   finalizationClaimedAt: { type: Date, default: null },
   customerProjectionApplied: { type: Boolean, default: false },
   ```
   None are enum values — compatible with existing `summaryStatus` enum.

2. `backend/models/Customer.js`: add field
   ```js
   projectedCallIds: { type: [String], default: [] },
   ```

3. `callFinalizer.js` `finalizeCall`:
   - If `summaryStatus === "completed"` → return existing Call (idempotent no-op)
   - If `summaryStatus === "failed"` → return existing Call (already terminal)
   - Atomic claim: `Call.findOneAndUpdate({ callId, summaryStatus: "pending", finalizationClaimed: false }, { $set: { finalizationClaimed: true, finalizationClaimedAt: new Date() } })`
     - If won (non-null): this process owns finalization → proceed to step 4
     - If lost (null): read current Call
       - If `summaryStatus === "completed"` → return (another process finished)
       - If `finalizationClaimed=true` and `finalizationClaimedAt` is within lease TTL → poll/wait for completion, then return
       - If `finalizationClaimed=true` and lease expired → try to re-claim (crash recovery). If re-claim succeeds, proceed to step 4. If re-claim fails again, poll for completion.
   - Run analysis, save analysis updates to Call (summaryStatus stays `"pending"`)
   - Call `updateCustomerAfterFinalization` → `updateCustomerAfterCall`
   - Set `customerProjectionApplied=true` on Call (counters applied marker)
   - Final step: `Call.findOneAndUpdate({ callId, summaryStatus: "pending", customerProjectionApplied: true }, { $set: { summaryStatus: "completed" } })`

4. `callFinalizer.js` `updateCustomerAfterFinalization`:
   - Call `updateCustomerAfterCall` (idempotent via `projectedCallIds`)

5. `customerService.js` `updateCustomerAfterCall`:
   - Single atomic conditional update:
     ```js
     Customer.findOneAndUpdate(
       {
         customerId,
         projectedCallIds: { $ne: callId },
         $or: [
           { latestCallAt: { $exists: false } },
           { latestCallAt: { $lte: incomingCallEndedAt } },
         ],
       },
       {
         $set: { ..., latestCallId: callId, latestCallAt: incomingCallEndedAt },
         $inc: { totalCalls: 1, totalIncomingCalls: isIncoming ? 1 : 0, totalOutgoingCalls: isOutbound ? 1 : 0 },
         $addToSet: { projectedCallIds: callId },
       },
       { returnDocument: "after" }
     )
     ```
   - If returns document → counters applied exactly once for this callId
   - If returns null → read Customer again:
     - If `projectedCallIds` contains `callId` → already applied by this call (idempotent skip, no error)
     - If `latestCallAt > incomingCallEndedAt` → stale call, newer call owns customer memory (skip, don't overwrite)
     - Otherwise → transient failure, retry (bounded)

**Failure recovery — exact sequence from requirements:**

Sequence: Customer counters incremented → crash before Call projection marker → newer call updates same customer → older call retried.

1. Call X (older): claim succeeds (`finalizationClaimed=true`), counters incremented (`projectedCallIds` contains X, `latestCallId=X`), crash before setting `customerProjectionApplied=true` and before marking Call completed (summaryStatus still `"pending"`)
2. Call Y (newer): claim succeeds (`finalizationClaimed=true`), counters incremented (`projectedCallIds` contains Y, `latestCallId=Y`), Call marked `completed`
3. Call X retried: claim fails (`finalizationClaimed=true` already). Read Call: `summaryStatus="pending"` (not completed), `finalizationClaimed=true`, lease may or may not be expired.
   - If lease not expired: poll/wait. Call X stays `pending`.
   - Fix: On retry, if `finalizationClaimed=true` and `customerProjectionApplied=false` but `projectedCallIds` contains callId (counters already applied), just set `customerProjectionApplied=true` and mark `completed` without re-running customer update.
   - If lease expired: re-claim succeeds. Customer update: `projectedCallIds: { $ne: X }` fails (X in set) → returns null → read Customer: `projectedCallIds` contains X → idempotent skip → set `customerProjectionApplied=true` → mark `completed`.
   ✓ Older call does not double-increment counters.

**Concurrency safety:**

- Two concurrent `finalizeCall` for same `callId`: only one wins the atomic claim (`finalizationClaimed: false → true`). The loser polls/waits and never runs analysis/customer update simultaneously with winner.
- Two concurrent calls for same customer (different callIds): both pass `projectedCallIds: { $ne: theirCallId }`, both increment counters, both add their callId to the set. The `$lte latestCallAt` condition prevents a stale call from overwriting newer customer memory.
- `retryWrites: true` already configured in `connection.js` for transient write error recovery.

**What must not change:**
- Call creation, `summaryStatus` enum values (`pending`/`completed`/`failed`), `verifyFinalizedCallPersistence` gate, Exotel flow, `finalizeCall` in-process concurrency guard in `exotelCall.js`, audio/language architecture, Customer collection schema (except additive `projectedCallIds` field), `updateCustomerAfterCall` signature used elsewhere.

**Tests to run:**
- New `backend/tests/callFinalizerIdempotency.test.js` (test DB): `finalizeCall` twice with same `callId`/conversation → `Customer.totalCalls` incremented exactly once; no duplicate summary; second call returns existing Call without error
- New `backend/tests/callFinalizerConcurrency.test.js` (test DB): two concurrent `finalizeCall` invocations for same `callId` → customer counters incremented exactly once, no error; loser does not run duplicate analysis/customer update
- New `backend/tests/callFinalizerPartialFailure.test.js` (test DB): the exact crash sequence (counters incremented → crash → newer call → older call retried) → older call does not increment counters again; Call X marked completed
- Stale-call scenario: older call finalized after newer call → newer customer memory preserved, counters not double-incremented

**Acceptance criteria:**
- Same `callId` contributes to customer counters exactly once, even under concurrent finalization
- Concurrent finalization of same call → single application, no double-count; loser does not duplicate analysis/customer update
- Retry after partial failure (counters applied but Call not completed) → no double-increment; Call marked completed
- Older call does not overwrite newer customer information (`latestCallAt` protection preserved)
- Failed customer update is not silently skipped — recoverable via `finalizationClaimed` lease + `customerProjectionApplied` marker
- No new `summaryStatus` enum values introduced
- `projectedCallIds` growth documented; no trimming initially (revisit at scale)

---

## Stage 2 — Cumulative interest scoring policy

**Files involved:**
- `backend/services/call/callFinalizer.js` (`updateCustomerAfterFinalization` passes analysis to customer update)
- `backend/services/customerService.js` (`updateCustomerAfterCall`, `interestScore` assignment)
- `backend/services/callAnalysis.js` (keep per-call `interestScore` as evidence contribution only; do NOT let it override cumulative customer score)

**What will change:**
- `callAnalysis.js`: remove the `no_response` penalty block (`Math.max(0, score - 10)`). Keep per-call base scores as evidence: `interested=70`, `uncertain=30`, `not_interested=0`, plus `callback_requested`/`demo_visit_confirmed` bonuses. The returned `analysis.interestScore` is treated as current-call evidence, not the final customer score.
- `customerService.js` `updateCustomerAfterCall`: replace `interestScore: analysis?.interestScore ?? null` with a cumulative policy applied using the existing `customer.interestScore` (read before update):
  - `callOutcome === "not_interested"` → `0` (explicit rejection overrides history).
  - `callOutcome === "no_response"` → leave `customer.interestScore` unchanged (unanswered call never reduces it).
  - `callOutcome === "callback_requested"` → `min(100, existing + 15)`.
  - `callOutcome === "demo_visit_confirmed"` → `min(100, existing + 20)`.
  - `interestStatus === "interested"` → `min(100, max(existing, 70))` (an interested call raises the floor to at least 70 but preserves a higher existing score).
  - `interestStatus === "uncertain"` → `existing` (insufficient evidence to alter).
  - Default/no evidence → `existing`.
- Existing score is the floor; score never decreases except `not_interested → 0`.

**What must not change:**
- `callOutcome`/`interestStatus` enum values, analysis JSON output shape, NVIDIA→Gemini fallback chain, per-call `analysis.interestScore` field (kept as evidence).

**Tests to run:**
- New `backend/tests/callAnalysisScoring.test.js` (offline): verify `no_response` does not reduce score; base scores for interested/uncertain/not_interested; callback/demo bonuses.
- New `backend/tests/customerServiceInterest.test.js` (test DB): two calls same customer — second is `no_response` → `interestScore` unchanged; `not_interested` → 0; `interested` after low existing → raised to at least 70 preserving higher existing; `callback_requested`/`demo_visit_confirmed` cumulative increases.

**Acceptance criteria:**
- `no_response` / unanswered call never reduces `interestScore`.
- `not_interested` sets `interestScore` to 0.
- Score is cumulative across calls using previous context + new evidence; existing score is the floor (only increases or zeroed).

---

## Stage 3 — Browser customer ID existence verification

**Files involved:**
- `backend/transports/browser.js` (`handleBrowserConnection`, lines ~83–89 `createCustomer`, ~347 `updateCustomerSummary`)

**What will change:**
- Before reusing the URL-supplied `customerId`, verify it exists via `getCustomerById(customerId)`. If a customer is found → reuse it. If not found (or invalid) → create a new customer via `createCustomer({ source: "browser" })` (do NOT pass the raw URL `customerId` to `createCustomer`, which generates its own ID).
- When saving customer summary/name, pass only a confirmed real `customer.customerId` to `updateCustomerSummary`/`updateCustomerName`. Never pass an unverified raw URL `customerId`.

**What must not change:**
- Browser WebSocket transport, Gemini Live session creation, audio handling, name-extraction heuristic.

**Tests to run:**
- New `backend/tests/browserCustomerId.test.js` (offline + test DB): valid existing URL `customerId` → reused; unknown/invalid URL `customerId` → new generated `customerId` (not the raw URL value); `updateCustomerSummary` called only with a real customer ID.

**Acceptance criteria:**
- No unverified ID is passed to customer update functions.
- Existing browser customers are reused by URL `customerId`; new ones get generated IDs.

---

## Stage 4 — Transcript end-to-end trace (investigation before fix)

**Files involved:**
- `backend/services/gemini/geminiLive.js` (`customerTranscriptBuffer`/`agentTranscriptBuffer`, `flushCustomerTranscript`, `resetCustomerFlushed`, `finalizeTranscripts`, `onclose`/`onerror`/`close`)
- `backend/transports/exotel/exotelStream.js` (`onTranscript` callback → `addTranscript`)
- `backend/services/call/callTranscript.js` (`addTranscript`, `clearTranscript`)
- `backend/services/call/callFinalizer.js` (`finalizeCall` persists `conversation` array)

**What will change:**
- Investigation only. Trace a customer utterance from Exotel media → Gemini `inputTranscription` → buffer flush (`finished === true` → "completed"; session close → `finalizeTranscripts` → "incomplete") → `addTranscript` → `state.conversation` → `finalizeCall` persistence.
- Identify the exact drop point, if any. Do NOT assume the incomplete-buffer hypothesis is confirmed. Candidate loss points to verify: (a) `finalizeTranscripts` not invoked on a terminal path, (b) `addTranscript` dropping empty/`falsy` text, (c) `customerFlushed` guard suppressing a flush, (d) `conversation` array cleared before persistence.
- If a safe, non-audio fix is clearly indicated (e.g., guarantee an `incomplete` customer buffer is persisted), implement that minimal fix only. No changes to `exotelAudio.js`, RMS, interruption, VAD, resampling, or WebSocket audio flow.

**What must not change:**
- Audio/interruption architecture, Exotel streaming, `exotelAudio.js`, `geminiLive.js` audio path, VAD settings.

**Tests to run:**
- New `backend/tests/transcriptBuffer.test.js` (offline): verify `finalizeTranscripts` preserves leftover `customerTranscriptBuffer` as `incomplete`; verify `addTranscript` appends entries without dropping; verify flush/reset behavior across consecutive utterances.

**Acceptance criteria:**
- Documented end-to-end transcript path with the exact drop point identified (or confirmed none at buffer layer). Any code change limited to transcript persistence, not audio.

---

## Stage 5 — Automated tests for critical backend services

**Files involved (new):**
- `backend/tests/phoneNormalizer.test.js` (offline)
- `backend/tests/callAnalysisScoring.test.js` (offline) — overlaps Stage 2
- `backend/tests/callFinalizerIdempotency.test.js` (test DB) — overlaps Stage 1
- `backend/tests/customerServiceInterest.test.js` (test DB) — overlaps Stage 2
- `backend/tests/browserCustomerId.test.js` (offline + test DB) — overlaps Stage 3
- `backend/tests/transcriptBuffer.test.js` (offline) — overlaps Stage 4
- `backend/tests/bulkCallPersistenceGate.test.js` (test DB, mocked Exotel) — overlaps Stage 6

**What will change:**
- Add test files using `node --test` + `assert`. Pure units run offline. Service-level tests target `MONGODB_URI_TEST` (separate test DB; no migration of existing DB). Exotel initiation stubbed so bulk processor tests don't make real calls.
- Leave `backend/tests/languageDetector.test.js` unchanged.

**Tests to run:**
- `npm test` (languageDetector) — must still pass.
- `npm run test:all` — all new + existing tests pass against test DB.

**Acceptance criteria:**
- Each critical service has automated coverage: normalizer, analysis scoring, finalizer idempotency, customer interest, browser customer ID, transcript buffer, bulk persistence gate.
- `npm run test:all` exits 0.

---

## Stage 6 — Bulk campaign: no delay + persistence gate (verification)

**Files involved:**
- `backend/services/call/bulkCallProcessor.js` (verification; no code change expected — loop already has no `sleep`)
- `backend/services/call/callFinalizer.js` (`verifyFinalizedCallPersistence` gate)
- `backend/services/call/callService.js` (`createCall`, `updateCall`)

**What will change:**
- None expected. Confirm `processBulkCall` loop proceeds immediately to the next recipient after `verifyFinalizedCallPersistence` returns, with no `sleep`. Confirm `gapBetweenCallsMs` config is not enforced in the loop.

**What must not change:**
- Sequential single-call-at-a-time guarantee, `activeBulkProcessors` in-memory lock, pause/resume/cancel behavior, DNC enforcement.

**Tests to run:**
- `backend/tests/bulkCallPersistenceGate.test.js` (test DB, mocked Exotel): two recipients → call 1 completes & persists → call 2 starts immediately (assert elapsed below a small threshold, no 20s sleep); exactly one active call at a time; persistence failure → campaign `failed`, next number NOT called, error retained.

**Acceptance criteria:**
- Next bulk call starts immediately after DB persistence verification (no delay).
- Persistence failure stops the campaign; next recipient is not dialed.

---

## Execution order

Run stages 1 → 2 → 3 → 4 → 5 → 6. Stages 1–3 touch shared code (`callFinalizer`/`customerService`/`browser`), so run `npm run test:all` after each before proceeding. Stage 4 is investigative. Stage 5 consolidates all tests. Stage 6 verifies gate/no-delay.

## Open questions / out of scope
- Crash/resume recovery after Node restart: `activeBulkProcessors` is in-memory only; stale `running`/`cancelling` MongoDB state is handled by `cancelBulkCall` but there is no automatic resume. Documented as a known limitation; out of scope this phase.
- Transcript Stage 4 may conclude no fix is needed (buffers are flushed on close). Fix only if a real drop point is found.
- Frontend is out of scope (TELE_AGENT_PROMPT.md backend-only rule); existing frontend left unchanged.
- Real Exotel calls not made; Exotel initiation is stubbed in tests.

## Validation command
`cd backend && npm run test:all` (against `MONGODB_URI_TEST`; offline tests run without DB).
