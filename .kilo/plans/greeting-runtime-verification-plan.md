# Controlled Runtime Verification — Initial Kannada Greeting

## Objective

Verify that the AI speaks the initial Kannada greeting without waiting for customer speech, and that customer audio received during greeting playback is buffered and delivered afterward.

## Constraints

- No real Exotel calls.
- No production database.
- No production configuration changes.
- No commits or pushes.
- Use a mocked Gemini Live session or a local test harness.
- Do not introduce arbitrary sleep timers into production code.
- Do not change the greeting text or language policy.

## Test Architecture

### Mock Layer

Create a mock `GoogleGenAI` module that:
- `ai.live.connect(config)` returns a mock session object with callbacks `onopen`, `onmessage`, `onerror`, `onclose`
- Mock session methods: `sendClientContent(params)`, `sendRealtimeInput(params)`, `close()`
- The mock captures all calls to `sendClientContent` and `sendRealtimeInput` for assertion
- Mock `onopen` fires via `setTimeout(..., 0)` to simulate async session ready

### Test Harness Entry Point

A new test file that:
1. Mocks `@google/genai` CommonJS module before requiring `geminiLive.js`
2. Requires `createGeminiLiveSession` and `buildInitialGreeting`
3. Calls `createGeminiLiveSession` with minimal options
4. Captures all `sendClientContent` and `sendRealtimeInput` calls via global arrays
5. Tests each scenario via direct method calls on the returned session object

## Files to Create

| File | Purpose |
|------|---------|
| `.kilo/plans/greeting-runtime-verification-plan.md` | This plan (created by plan agent) |
| `backend/tests/greetingRuntime.test.js` | New test file for controlled runtime verification |

## Exact Test Cases

### T1 — Session becomes ready

Call `createGeminiLiveSession(baseOptions)`. Assert the returned object has `sendClientContent`, `sendAudio`, `sendText`, `isOpen`, `isClosed`, `close` methods. Assert `isOpen()` returns true.

### T2 — Initial greeting sent automatically

Mock `buildInitialGreeting` or use the real one. After calling `createGeminiLiveSession`, the greeting should be sent automatically via `session.sendClientContent()`. Assert:
- `sendClientContent` called exactly once
- Payload: `turns[0].role === 'user'`
- `turns[0].parts[0].text` contains `ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.`
- `turnComplete === true`

### T3 — First greeting audio received

The mock `session.sendClientContent` captures the call. After sending the greeting, verify the `sendClientContent` call was made (the model would then produce audio). Since we mock the session, we assert `sendClientContent` was invoked with the greeting text.

### T4 — Customer audio arriving during greeting is buffered

1. Send greeting via `sendClientContent()` (sets `greetingInProgress = true`)
2. Call `session.sendAudio('chunk-1')`, `sendAudio('chunk-2')`
3. Assert `sendRealtimeInput` was NOT called (audio was buffered)
4. Assert `getSendRealtimeInputCalls().length === 0`

### T5 — turnComplete flushes buffered audio in FIFO order

1. Send greeting via `sendClientContent()`
2. Buffer audio: `sendAudio('buf-1')`, `sendAudio('buf-2')`, `sendAudio('buf-3')`
3. Simulate `turnComplete` by invoking the internal `onmessage` callback with `{ serverContent: { turnComplete: true } }`
   - Since `onmessage` is internal, instead test the invariant: after greeting completion, new audio forwards directly
   - Or: mock the `onmessage` via wrapping `createGeminiLiveSession` to intercept messages
4. Assert buffered audio was flushed via `sendRealtimeInput` in order: `buf-1`, `buf-2`, `buf-3`

### T6 — turnComplete without modelParts also flushes audio

1. Send greeting via `sendClientContent()`
2. Buffer audio: `sendAudio('buf-no-parts')`
3. Simulate `turnComplete` with NO `modelTurn.parts` (empty)
4. Assert buffer was flushed (audio sent via `sendRealtimeInput`)
5. Assert `greetingInProgress === false`

### T7 — Duplicate turnComplete does not duplicate audio

1. Send greeting, buffer one chunk
2. Simulate `turnComplete` twice in a row
3. Assert audio was sent exactly once via `sendRealtimeInput`
4. Assert `greetingInProgress === false` after first flush

### T8 — Later unrelated turnComplete cannot flush greeting audio

1. Send greeting, buffer one chunk
2. Flush on first `turnComplete`
3. Send more audio (now forwards directly, no buffering)
4. Simulate another `turnComplete` (unrelated to greeting)
5. Assert no additional audio was flushed (buffer was already empty)

### T9 — Closing/finalizing clears buffered audio

1. Send greeting, buffer audio: `sendAudio('buf-1')`
2. Call `session.close()`
3. Call `session.sendAudio('post-close-chunk')`
4. Assert `sendRealtimeInput` was NOT called for post-close chunk

### T10 — Closed session cannot send additional audio

1. Close session
2. Call `session.sendAudio('chunk')`
3. Assert `sendRealtimeInput` was NOT called
4. Call `session.sendClientContent(...)`
5. Assert no new `sendClientContent` call recorded (wrapper returns early on `closed`)

### T11 — Timestamps captured correctly

The test harness wraps `Date.now()` or checks that `greeting_trigger_send` and `greeting_trigger_complete` logs appear in order. Since we cannot easily capture console.log, we assert the greeting send happens before session returns (the `sendClientContent` call happens synchronously after session creation).

### T12 — Session close during greeting clears buffer

1. Send greeting
2. Buffer audio: `sendAudio('during-greeting')`
3. Call `session.close()`
4. Call `session.sendAudio('after-close')`
5. Assert `sendRealtimeInput` calls === 0

## How to Test the Actual `onmessage` Callback

The `onmessage` handler is a closure inside `createGeminiLiveSession` and is not exposed. Options:

**Option A — Mock `ai.live.connect` to return a session that invokes `config.callbacks.onmessage`** (recommended)

Modify the mock's `connect` to accept the `config` object and store `config.callbacks.onmessage`. The test can then invoke `onmessage({ serverContent: { turnComplete: true } })` directly to simulate the greeting completion event.

This requires changing only the test mock, not production code.

**Option B — Expose `onmessage` via a test-only hook** (not recommended)

Would require production code changes, which contradicts the constraint.

**Option A is the plan.** The mock `connect` stores `config.callbacks` and the test can call `onmessage` directly to simulate real Gemini Live messages.

## Expected Assertions

| Test | Assertion |
|------|-----------|
| T1 | `session.isOpen()` === true; all 5 methods exist |
| T2 | `sendClientContent` called once; `turnComplete === true`; role === 'user'; text contains Kannada greeting |
| T3 | `sendClientContent` call captured with greeting text |
| T4 | `sendRealtimeInput` calls === 0 after buffering |
| T5 | `sendRealtimeInput` calls === 3 after flush; order: buf-1, buf-2, buf-3 |
| T6 | `sendRealtimeInput` calls === 1 after turnComplete without modelParts |
| T7 | `sendRealtimeInput` calls === 1 after duplicate turnComplete |
| T8 | No additional sends after unrelated turnComplete |
| T9 | `sendRealtimeInput` calls === 0 after session close |
| T10 | `sendRealtimeInput` calls === 0 after closed session |
| T11 | Greeting send timestamp logged before session returns |
| T12 | `sendRealtimeInput` calls === 0 after close during greeting |

## How to Run Tests Safely

```
cd C:\Users\prajwal raj\Desktop\ai-voice-platform\backend
node --test tests/greetingRuntime.test.js --experimental-test-timeout=10000
```

- No real Exotel calls (all mocked)
- No production database (all in-memory)
- No production configuration changes
- No commits or pushes

## Limitations of Mock vs Real Gemini Session

| Aspect | Mock | Real |
|--------|------|------|
| `sendClientContent` delivery | Recorded in global array | Actually transmitted to Gemini model |
| `sendRealtimeInput` delivery | Recorded in global array | Actually transmitted; VAD processes audio |
| `turnComplete` timing | Manually triggered by test | Emitted by Gemini model after processing |
| Model response generation | None (mock) | Actual LLM generates audio |
| Audio playback | Not applicable | Real PCM16 audio to Exotel |
| Network errors | Not simulated | Possible connection drops |

The mock tests the **orchestration logic** (buffering, flushing, lifecycle) but not the **model behavior** (actual greeting audio generation). A real runtime test would require Exotel credentials and a live Gemini API key, which is out of scope per constraints.

## Success Criteria

1. Greeting is sent automatically via `sendClientContent` with `turnComplete: true` and Kannada text
2. Customer audio during greeting is buffered (not forwarded)
3. `turnComplete` flushes buffer in FIFO order
4. `turnComplete` without `modelParts` also flushes
5. Duplicate `turnComplete` does not duplicate audio
6. Session close clears buffer and prevents further sends
7. All timestamps are captured correctly
8. All 12 test cases pass