# TELEAGENT REPLICA — BACKEND-FIRST IMPLEMENTATION INSTRUCTIONS

You are working on the `Tele_Agent_nov` project.

This project is a production-oriented AI voice agent and CRM backend for **Tejo EV**, using MongoDB, Node.js, Exotel for production telephony, and Gemini for AI voice interaction and call analysis.

The frontend has intentionally been deleted for now.

Your job is to work on the **backend only** and prepare a reliable foundation for the outbound bulk-calling system.

---

# 1. VERY IMPORTANT WORKING RULE

Before modifying anything:

1. Inspect the complete existing backend structure.
2. Inspect the relevant existing models, services, controllers, routes, Exotel transport, call lifecycle, and Gemini integration.
3. Understand how the current inbound/outbound voice flow works.
4. Identify what can be reused.
5. Identify what is actually broken or missing.
6. Do NOT rewrite working architecture just because you would design it differently.
7. Do NOT modify the frontend because it has intentionally been deleted.
8. Do NOT create a second competing implementation of the same functionality.
9. Do NOT create duplicate customer/call systems.
10. Do NOT modify GitHub history or delete unrelated files.
11. Never expose or commit secrets from `.env`.

You are allowed to modify backend files, add required backend files, and remove obsolete backend files only when your inspection proves they are no longer needed.

---

# 2. CURRENT PROJECT DIRECTION

The project is now being developed backend-first.

The frontend has been deleted intentionally.

Do NOT recreate the frontend.

The immediate goal is:

> Build a reliable backend campaign engine that can sequentially call a list of customer phone numbers through Exotel and only proceed to the next number after the previous call has been completely disconnected and its call data has been successfully persisted/finalized in MongoDB.

This reliability requirement is more important than adding UI features right now.

---

# 3. CORE PRODUCTION FLOW

The desired outbound bulk campaign flow is:

```text
Create Bulk Campaign
        ↓
Validate phone numbers
        ↓
Create campaign + recipients
        ↓
Start campaign
        ↓
Take NEXT pending number
        ↓
Initiate ONE Exotel call
        ↓
Wait until current call is completely finished
        ↓
Receive/finalize current call data
        ↓
Persist current Call record in MongoDB
        ↓
Verify MongoDB persistence succeeded
        ↓
Finalize required call state
        ↓
Only then wait 20 seconds
        ↓
Initiate NEXT call
        ↓
Repeat
```

There must NEVER be two active outbound campaign calls at the same time for the same campaign.

---

# 4. HARD PERSISTENCE GATE

This is one of the most important requirements.

The next number must NOT be called merely because the previous Exotel call disconnected.

The sequence must be:

```text
Call disconnected
        ↓
Call data finalized
        ↓
MongoDB write succeeds
        ↓
MongoDB persistence is verified
        ↓
20-second delay
        ↓
Next call
```

If MongoDB persistence fails:

```text
Call disconnected
        ↓
MongoDB persistence fails
        ↓
STOP CAMPAIGN
        ↓
DO NOT CALL NEXT NUMBER
```

The campaign should enter a clear failed/paused state and retain an error such as:

```text
Unable to persist the completed call data to MongoDB. Campaign execution has been stopped to prevent data loss.
```

Do not silently continue.

Do not skip the number.

Do not wait 20 seconds and continue.

Do not start another call.

---

# 5. EXACT 20-SECOND GAP

After the current call has been successfully finalized and persisted:

```text
await 20 seconds
```

Then initiate the next call.

The default gap must be:

```text
20000 ms
```

Do not use 5 seconds, 10 seconds, or an arbitrary delay.

Make this configurable internally if appropriate, but the production default must be exactly 20 seconds.

---

# 6. ONLY ONE ACTIVE CALL

For one campaign:

```text
Number 1 → call → disconnect → persist → wait 20 sec
Number 2 → call → disconnect → persist → wait 20 sec
Number 3 → call → disconnect → persist → wait 20 sec
...
```

Never:

```text
Number 1 → call
Number 2 → call
Number 3 → call
```

at the same time.

Concurrency must not accidentally occur because of:

- multiple async calls
- missing `await`
- duplicate scheduler execution
- webhook retries
- server callbacks
- campaign restart
- race conditions
- duplicate API requests

Protect the campaign processor from duplicate execution.

---

# 7. CUSTOMER MODEL

Use the existing Customer model where possible.

Do NOT create another master customer collection unless absolutely necessary.

The Customer should represent the persistent customer identity.

Required customer-level information includes:

- customer ID
- name
- phone number
- direction where appropriate
- combined summary of the customer's calls
- createdAt
- updatedAt
- latest call information where useful
- interest information where appropriate
- follow-up information where appropriate

A customer can have multiple calls.

The customer should NOT contain a duplicate independent copy of every Call record.

Relationship:

```text
Customer
   ↓
multiple Calls
```

---

# 8. CALL MODEL

Use the existing Call model where possible.

A Call represents ONE actual phone call.

The Call record should support:

### Identity

- callId
- external Exotel call SID
- customerId
- phoneNumber

### Direction

```text
inbound
outbound
```

### Status

The system should support meaningful lifecycle states such as:

```text
created
initiated
ringing
answered
completed
failed
no_answer
```

Use the existing project's terminology where possible instead of introducing unnecessary duplicate states.

### Timing

Store actual timestamps as JavaScript/MongoDB `Date` values:

- startedAt
- answeredAt
- endedAt

Store:

- durationSeconds
- last call time where appropriate

Do NOT store IST as the actual database timezone.

MongoDB should store actual timestamps.

IST should be applied when displaying dates later.

---

# 9. CALL ANALYSIS / INTEREST

After a call is completed, the system should be able to store:

```text
interestStatus:
    interested
    not_interested
    uncertain
```

If the customer is interested, support:

```text
interestPercentage: 1–100
```

Do not invent an interest percentage when the analysis does not support one.

---

# 10. FOLLOW-UP

Call records should support:

```text
followUpRequired
followUpDate
followUpAt
callbackStatus
callbackReason
nextAction
```

Use proper MongoDB `Date` values for actual timestamps.

When later displayed to users, dates/times should be converted to Indian Standard Time.

Never store `"IST"` as a fake timezone inside a Date field.

---

# 11. CALL SUMMARY

Each completed call should be capable of storing:

- summary
- language
- call outcome
- interest status
- follow-up requirement
- callback reason
- next action
- summary status

The customer should also have a customer-level summary that represents the customer's overall interaction history.

Do not destroy previous call summaries when a new call occurs.

---

# 12. CUSTOMER + CALL RELATIONSHIP

The intended relationship is:

```text
Customer
   │
   ├── Call 1
   ├── Call 2
   ├── Call 3
   └── Call N
```

For bulk campaigns:

```text
Bulk Campaign
   │
   ├── Recipient 1
   │      └── Customer
   │             └── Call(s)
   │
   ├── Recipient 2
   │      └── Customer
   │             └── Call(s)
   │
   └── Recipient N
          └── Customer
                 └── Call(s)
```

Do not duplicate the same customer master record simply because the customer appears in multiple campaigns.

---

# 13. BULK CAMPAIGN ARCHITECTURE

The preferred conceptual architecture is:

```text
BULK CAMPAIGN
    │
    ├── RECIPIENT
    │      │
    │      └── CUSTOMER
    │              │
    │              └── CALL
    │
    └── RECIPIENT
           │
           └── CUSTOMER
                   │
                   └── CALL
```

A campaign recipient represents a phone number/customer participating in that particular campaign.

A Call represents an actual phone call attempt.

Do not mix campaign management state with the universal Call history unnecessarily.

---

# 14. IMPORTANT BULK CAMPAIGN STATE

A campaign should be able to clearly represent states such as:

```text
created
running
paused
completed
failed
cancelled
```

The campaign should maintain enough information to know:

- total recipients
- processed count
- answered count
- failed count
- no-answer count
- current recipient
- current call ID
- last successfully persisted call
- failure reason
- startedAt
- completedAt

Use the existing `BulkCall` model if it is suitable after inspection.

Do NOT blindly preserve bad legacy structure.

If the existing model embeds all phone numbers and that is sufficient for the current MVP, it may be reused.

If a separate recipient model is clearly necessary, explain why before implementing it.

---

# 15. PHONE NUMBER NORMALIZATION

Phone numbers must be normalized consistently before calling.

For Indian numbers, support common formats such as:

```text
9187715069
+919187715069
919187715069
09187715069
```

but do NOT blindly transform arbitrary invalid numbers.

A normalization failure must be explicit.

Do not turn:

```text
invalid input
```

into a potentially incorrect phone number.

Validate the normalized number before initiating an Exotel call.

---

# 16. EXOTEL

Production telephony uses Exotel.

Do NOT replace the existing Exotel architecture unless inspection proves it is broken.

Do NOT create a second Exotel integration.

Reuse the existing:

- Exotel initiation logic
- webhook/callback handling
- stream handling
- external call SID tracking
- call context
- call finalization

The campaign engine should sit around the existing call architecture.

Conceptually:

```text
Bulk Campaign Processor
        ↓
Existing Exotel Call Initiation
        ↓
Existing Exotel Call Lifecycle
        ↓
Existing Call Finalizer
        ↓
MongoDB
        ↓
Bulk Campaign Processor
```

---

# 17. GEMINI / AI

Do NOT rewrite Gemini Live simply to implement bulk calling.

The current voice architecture already uses Gemini for voice interaction and call analysis.

Preserve the working Gemini architecture.

Bulk campaign orchestration should not duplicate Gemini functionality.

After a call ends, existing call finalization/analysis should be used where appropriate.

---

# 18. CRITICAL DISTINCTION: RAW CALL PERSISTENCE VS AI ENRICHMENT

Do not make the entire campaign dependent on Gemini being perfect if the raw call record can already be persisted.

The critical reliability requirement is:

```text
Completed call
    ↓
Raw/final Call record persisted successfully
```

Gemini analysis is enrichment.

If Gemini temporarily fails:

- preserve the raw completed Call record
- record the analysis failure appropriately
- do not lose the call
- do not create duplicate calls
- do not overwrite valid data with fake values

However, if the project's definition of "finalized call" requires additional mandatory persistence, clearly identify that requirement and implement it deliberately rather than silently assuming it.

---

# 19. CALL FINALIZATION

Inspect the existing `callFinalizer.js` carefully.

It already has important behavior around:

- finding the existing Call
- calculating endedAt
- calculating duration
- persisting completion
- Gemini analysis
- customer updates
- summary status
- call outcome

Reuse this behavior.

Do not create a second independent finalizer.

The bulk campaign processor should wait for the existing call lifecycle to reach a reliable final state.

If the existing finalizer needs a small change to expose a reliable success/failure result to the campaign processor, make that change carefully.

---

# 20. MONGODB SUCCESS MUST BE REAL

Do not consider this successful:

```js
await someFunction();
```

simply because the function did not immediately throw.

The campaign processor should receive a meaningful success/failure result from the persistence layer.

For the critical Call persistence:

```text
MongoDB write succeeds
        ↓
returned document/result is valid
        ↓
expected callId exists
        ↓
expected completed state exists
        ↓
persistence confirmed
```

If verification fails:

```text
STOP CAMPAIGN
```

---

# 21. DUPLICATE CALL PROTECTION

Protect against duplicate processing caused by:

- Exotel webhook retries
- duplicate callbacks
- duplicate campaign-start requests
- process restart
- async race conditions

Before creating a new Call record for an existing external call:

```text
check callId
check externalCallSid
```

Do not create duplicate Call records for the same actual phone call.

---

# 22. CAMPAIGN PROCESSOR

Implement a dedicated campaign execution service if one does not already exist.

Its responsibility should be approximately:

```text
startCampaign()
    ↓
acquire campaign execution lock
    ↓
load campaign
    ↓
find next pending recipient
    ↓
initiate call
    ↓
mark recipient/campaign state
    ↓
wait for call completion
    ↓
verify Call persistence
    ↓
if persistence failed:
        fail campaign
        STOP
    ↓
wait 20 seconds
    ↓
process next recipient
    ↓
when no recipients remain:
        mark campaign completed
```

The processor must NOT blindly assume that an Exotel initiation response means the call completed.

---

# 23. CAMPAIGN RESTART / RESUME

Think carefully about what happens if Node.js restarts.

Do not implement unsafe automatic duplication.

At minimum, the persisted campaign state should make it possible to determine:

```text
Which recipient was last successfully processed?
Which Call was last successfully persisted?
Is there currently an active call?
Did the campaign fail?
```

Do not automatically re-dial a number if the system cannot determine whether its previous call actually completed.

If full crash recovery is too large for this phase, document the limitation rather than pretending it is solved.

---

# 24. ERROR HANDLING

Errors must be explicit and actionable.

Examples:

### Invalid phone number

```text
Invalid phone number. Recipient was not called.
```

### Exotel initiation failure

```text
Unable to initiate the Exotel call. Campaign execution has been stopped.
```

### Call completion timeout

```text
Unable to confirm completion of the current call. Campaign execution has been stopped.
```

### MongoDB persistence failure

```text
Unable to persist the completed call data to MongoDB. Campaign execution has been stopped.
```

Never silently continue after a critical failure.

---

# 25. LOGGING

Add useful structured logs around campaign execution.

At minimum log:

```text
Campaign ID
Recipient number
Call ID
External call SID
Current campaign state
Call state
MongoDB persistence result
20-second delay
Next recipient
Failure reason
```

Do NOT log:

- API keys
- MongoDB passwords
- authentication tokens
- secrets from `.env`

Phone numbers should be logged carefully; avoid unnecessary exposure of full sensitive numbers in production logs.

---

# 26. API DESIGN

Inspect the existing routes first.

If routes already exist, reuse them.

The backend should eventually support operations conceptually like:

```text
POST   /api/bulk-calls
POST   /api/bulk-calls/:bulkId/start
GET    /api/bulk-calls/:bulkId
GET    /api/bulk-calls/:bulkId/status
POST   /api/bulk-calls/:bulkId/pause
POST   /api/bulk-calls/:bulkId/cancel
```

Do not create duplicate routes if equivalent routes already exist.

The frontend will be rebuilt later using these APIs.

---

# 27. FRONTEND

The frontend has been intentionally deleted.

DO NOT:

- recreate frontend
- install frontend dependencies
- create React pages
- create Vite files
- modify frontend code
- spend time on frontend UI

Backend only for this phase.

---

# 28. EXISTING FILES THAT MUST BE INSPECTED

Before implementation, inspect at least:

```text
backend/models/Customer.js
backend/models/Call.js
backend/models/BulkCall.js
backend/services/call/callService.js
backend/services/call/callFinalizer.js
backend/services/call/callContext.js
backend/services/customer/customerService.js
backend/services/customer/
backend/services/callbackService.js
backend/services/callbackScheduler.js
backend/transports/exotel/
backend/routes/
backend/controllers/
backend/server.js
backend/package.json
```

Also inspect any actual file responsible for:

```text
phone normalization
Exotel outbound initiation
Exotel webhook handling
call completion
MongoDB persistence
Gemini call analysis
```

Do not assume filenames from this prompt are correct if the repository contains a different implementation.

---

# 29. IMPORTANT EXISTING BEHAVIOR

The existing architecture has already handled important voice functionality.

Preserve working behavior.

Known requirements include:

- production inbound calls through Exotel
- production outbound calls through Exotel
- Gemini Live voice interaction
- Kannada + English natural voice behavior
- Tejo EV knowledge
- call analysis
- customer creation/update
- call finalization
- callback/follow-up logic

Do not break these while implementing bulk campaigns.

---

# 30. DATABASE API STYLE

The project uses Mongoose.

Avoid deprecated Mongoose patterns.

For update operations, use the project's modern return-document behavior.

Do not introduce unnecessary deprecation warnings.

Keep database connection architecture unchanged unless there is a proven problem.

---

# 31. TIMEZONE

Database:

```text
UTC / actual Date values
```

Display later:

```text
Asia/Kolkata
```

Do not manually add 5 hours 30 minutes to database dates.

Do not store fake IST strings where a Date is expected.

---

# 32. DO NOT OVERENGINEER

Do not introduce Redis, Kafka, RabbitMQ, BullMQ, Kubernetes, microservices, or another distributed architecture unless the existing project genuinely requires it.

For the current MVP:

```text
Node.js
+
MongoDB
+
Mongoose
+
Exotel
+
existing Gemini architecture
```

is enough.

An in-memory campaign execution lock can be acceptable for a single backend process, but clearly document that limitation.

---

# 33. IMPLEMENTATION ORDER

Follow this order.

## PHASE 1 — INSPECT

Inspect the existing backend.

Identify:

- existing models
- existing bulk-call implementation
- existing Exotel initiation
- existing webhook flow
- existing call finalization
- existing customer relationship
- existing phone normalization
- existing callback handling

Do not code before understanding these.

---

## PHASE 2 — PLAN

Produce a concise implementation plan.

The plan must clearly identify:

```text
Files to modify
Files to create
Files to remove, if any
Why each change is necessary
How existing Exotel flow is preserved
How MongoDB persistence becomes the campaign gate
How 20-second sequencing works
How duplicate execution is prevented
```

Avoid unnecessary changes.

---

## PHASE 3 — IMPLEMENT

Implement the smallest clean architecture that satisfies the requirements.

Prefer modifying existing services over creating duplicate services.

Keep responsibilities separated:

```text
Call model
    ↓
Call service
    ↓
Call finalizer
    ↓
Bulk campaign processor
    ↓
Exotel transport
```

---

# 34. DO NOT MODIFY THESE WITHOUT A REASON

Do not rewrite:

```text
Gemini Live architecture
Exotel streaming architecture
working voice agent architecture
database connection architecture
browser test architecture
```

The browser test path is NOT part of this task.

Production Exotel is the priority.

---

# 35. TESTING REQUIREMENT

After implementation, test the backend logic.

At minimum verify the following scenarios.

### Scenario 1 — Two numbers

```text
Number 1 called
Number 1 ends
Call 1 persisted
MongoDB persistence confirmed
20 seconds
Number 2 called
```

### Scenario 2 — MongoDB persistence failure

```text
Number 1 ends
MongoDB persistence fails
Campaign becomes failed/paused
Number 2 is NOT called
```

### Scenario 3 — Exotel initiation failure

```text
Number 1 cannot be initiated
Campaign stops
Number 2 is NOT called
```

### Scenario 4 — Duplicate webhook

Send/process the same completion event twice.

Expected:

```text
one Call record
no duplicate Call
campaign advances only once
```

### Scenario 5 — Multiple start requests

Start the same campaign twice.

Expected:

```text
only one processor runs
only one active call exists
```

### Scenario 6 — No answer

Verify that:

```text
call is finalized
status = no_answer
Call is persisted
campaign continues only after persistence is confirmed
20-second delay occurs
next call starts
```

### Scenario 7 — Final recipient

After the final recipient:

```text
campaign = completed
completedAt = populated
no further calls
```

---

# 36. IMPORTANT: DO NOT FAKE TEST RESULTS

Do not claim:

```text
MongoDB persistence verified
```

unless the code actually verified it.

Do not claim:

```text
Exotel tested
```

unless a real test was performed.

Do not fabricate API responses, logs, or database records.

Clearly distinguish:

```text
implemented
verified by code inspection
locally tested
requires real Exotel test
```

---

# 37. ENVIRONMENT / SECRETS

Never print or commit actual secret values.

Use environment variables:

```text
MONGODB_URI
EXOTEL_API_KEY
EXOTEL_API_TOKEN
GEMINI_API_KEY
```

If `.env` is already configured, preserve it.

Ensure `.env` remains ignored by Git.

---

# 38. GITHUB

Do not assume GitHub is available for writing.

The coding agent may modify the local working tree as part of the task.

The human developer will review and upload/commit changes to GitHub separately.

Do not rewrite Git history.

Do not force-push.

Do not delete unrelated branches or repository history.

---

# 39. CODE QUALITY

Use:

- async/await
- proper error handling
- meaningful function names
- small responsibilities
- clear comments only where useful
- existing project conventions
- existing module system
- existing logging style

Avoid:

- duplicated business logic
- deeply nested promises
- hidden background loops
- unhandled async promises
- silent error swallowing
- magic numbers
- duplicate database records
- fake success states

---

# 40. VERY IMPORTANT ARCHITECTURAL RULE

The campaign processor is NOT the owner of the phone call itself.

The existing Exotel call system remains responsible for:

```text
dialing
call connection
audio
voice agent
webhooks
call completion
```

The campaign processor is responsible for:

```text
which number comes next
when the current call is considered safely persisted
whether the campaign can continue
20-second delay
stopping on persistence failure
```

Keep these responsibilities separate.

---

# 41. FINAL ACCEPTANCE CRITERIA

The implementation is acceptable only if all of the following are true:

### A. Backend-only

No frontend recreation.

### B. Sequential

Only one campaign call is active at a time.

### C. Completion-aware

The next call does not begin merely because the previous call was initiated.

### D. Persistence-gated

The next call does not begin until the previous Call data is successfully persisted/finalized in MongoDB.

### E. Failure-safe

If critical MongoDB persistence fails, the campaign stops.

### F. Exact delay

After successful persistence, wait 20 seconds before the next call.

### G. No duplicates

Duplicate webhooks or duplicate campaign-start requests do not create duplicate calls.

### H. Existing voice preserved

Do not break the existing Exotel + Gemini voice architecture.

### I. Customer history preserved

Multiple calls remain associated with the correct Customer.

### J. Real timestamps

MongoDB uses proper Date values and later UI can display them as IST.

### K. Production-oriented

No browser-test dependency for the campaign system.

---

# 42. IMPORTANT RESPONSE FORMAT AFTER IMPLEMENTATION

After making changes, report:

## 1. Files inspected

List the important files you inspected.

## 2. Files changed

List every modified file.

## 3. Files created

List every new file.

## 4. Files deleted

List any deleted backend files and explain why.

## 5. Architecture

Explain the final flow:

```text
Campaign
→ Recipient
→ Exotel
→ Call completion
→ Call finalization
→ MongoDB verification
→ 20 seconds
→ next recipient
```

## 6. Persistence gate

Explain exactly how the system knows MongoDB persistence succeeded.

## 7. Failure behavior

Explain exactly what happens if MongoDB persistence fails.

## 8. Duplicate protection

Explain how duplicate campaign execution and duplicate webhook processing are prevented.

## 9. Testing

Report which tests were actually performed and their results.

Do not claim tests that were not actually performed.

## 10. Remaining risks

Clearly list anything that still requires a real Exotel/MongoDB production test or further work.

---

# FINAL INSTRUCTION

Do not blindly follow this specification if the existing repository proves that a particular assumption is incorrect.

Instead:

1. Inspect the actual repository.
2. Identify the discrepancy.
3. Explain the discrepancy.
4. Preserve existing working architecture.
5. Implement the safest correct solution.
6. Avoid unnecessary rewrites.
7. Keep the backend maintainable.

The goal is not to produce the largest amount of code.

The goal is to produce a **reliable production backend foundation for sequential outbound Tejo EV campaigns**, where **data persistence is the hard gate before the next call begins**.

The frontend will be implemented later after this backend is verified.