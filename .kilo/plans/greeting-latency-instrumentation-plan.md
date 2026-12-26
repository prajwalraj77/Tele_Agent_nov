# Initial Greeting Latency Instrumentation Plan

## Goal

Improve timing instrumentation for initial Kannada greeting latency, correcting two measurement issues:

1. Greeting trigger can occur before `createVoiceAgent()` completes — must not calculate voice-agent-ready → greeting-trigger using `create_voice_agent_end`.
2. `firstAudioDeliveredAt` is recorded AFTER `queueAudioForExotel()` (queue, not send) — must rename to `first_audio_queued_for_exotel` and add a new `first_audio_sent_to_exotel_websocket` timestamp at the actual WebSocket `ws.send()` call.

## Files to Modify

### 1. `backend/agent/voiceAgent.js`

**No timestamp changes needed.** Existing logs already correct:
- Line 215: `[TIMING] greeting_trigger_send ${Date.now()} callId=${callId}` — before `sendClientContent()`
- Line 227: `[TIMING] greeting_trigger_complete ${Date.now()} callId=${callId}` — after `sendClientContent()` returns

### 2. `backend/services/gemini/geminiLive.js`

**Add missing timestamp for session ready:**
- Line 837: `console.log("Gemini Live session ready.")` → add timestamp + callId:
  ```javascript
  console.log(`[TIMING] gemini_session_ready ${Date.now()} callId=${callId}`);
  ```
  Requires `callId` to be available in scope (it's a parameter at line 63).

### 3. `backend/transports/exotel/exotelCall.js`

**Fix `firstAudioDeliveredAt` naming:**
- Line 305: `state.firstAudioDeliveredAt = Date.now()` → rename variable to `state.firstAudioQueuedForExotel` — this is set AFTER `queueAudioForExotel()` (line 299), NOT after WebSocket send.
- Line 307-309: Update log message to `First AI audio queued for Exotel after:` and add `callSid=${state.callSid}`:
  ```javascript
  console.log(
    `[TIMING] first_audio_queued_for_exotel ${Date.now()} callSid=${state.callSid}`,
  );
  ```

**Add missing timestamp variables to state:**
- `state.firstGeminiAudioAt` (line 287) — already exists, already has `callSid` missing from its log (line 289-293). Add `callSid=${state.callSid}`.

### 4. `backend/transports/exotel/exotelClient.js`

**Add new timestamp for actual WebSocket send:**
- `sendOneAudioChunk()` (line 137-146): `state.firstExotelAudioAt` already set here when `ws.send()` succeeds. This IS `first_audio_sent_to_exotel_websocket`. Keep existing behavior but ensure log includes `callSid`:
  ```javascript
  console.log(`[TIMING] first_audio_sent_to_exotel_websocket ${Date.now()} callSid=${state.callSid}`);
  ```

---

## Event Definitions

| Event | Location | Source Variable | Log Format |
|---|---|---|---|
| `exotel_start_received` | `exotelStream.js:940` | `[TIMING] exotel_start_event` | `[TIMING] exotel_start_event ${ts} callSid=${cs}` |
| `gemini_session_ready` | `geminiLive.js:837` | N/A (add) | `[TIMING] gemini_session_ready ${ts} callId=${cid}` |
| `greeting_trigger_sent` | `voiceAgent.js:215` | `[TIMING] greeting_trigger_send` | `[TIMING] greeting_trigger_send ${ts} callId=${cid}` |
| `greeting_trigger_send_completed` | `voiceAgent.js:227` | `[TIMING] greeting_trigger_complete` | `[TIMING] greeting_trigger_send_completed ${ts} callId=${cid}` |
| `first_gemini_audio_received` | `exotelCall.js:287` | `state.firstGeminiAudioAt` | `[TIMING] first_gemini_audio_received ${ts} callSid=${cs}` |
| `first_audio_queued_for_exotel` | `exotelCall.js:305` | `state.firstAudioDeliveredAt` → rename to `firstAudioQueuedForExotel` | `[TIMING] first_audio_queued_for_exotel ${ts} callSid=${cs}` |
| `first_audio_sent_to_exotel_websocket` | `exotelClient.js:137` | `state.firstExotelAudioAt` | `[TIMING] first_audio_sent_to_exotel_websocket ${ts} callSid=${cs}` |

---

## Timestamp Ownership & Lifecycle

| Event | File | Line | Initialized | Recorded | Lifetime |
|---|---|---|---|---|---|
| exotel_start_received | exotelStream.js | 245 / 940 | `state.callStartedAt = Date.now()` (line 245) | Log line 940 | Entire call |
| gemini_session_ready | geminiLive.js | 837 (add) | N/A | Log line 837 (modify) | Session lifetime |
| greeting_trigger_sent | voiceAgent.js | 215 | N/A | Log line 215 | Session lifetime |
| greeting_trigger_send_completed | voiceAgent.js | 227 | N/A | Log line 227 | Session lifetime |
| first_gemini_audio_received | exotelCall.js | 287 | `state.firstGeminiAudioAt = null` (line 263) | Line 287 `Date.now()` | Once per call |
| first_audio_queued_for_exotel | exotelCall.js | 305 | `state.firstAudioDeliveredAt = null` (line 268) → rename to `firstAudioQueuedForExotel` | Line 305 `Date.now()` | Once per call |
| first_audio_sent_to_exotel_websocket | exotelClient.js | 137 | `state.firstExotelAudioAt = null` (line 266) | Line 137 `Date.now()` | Once per call |

---

## Elapsed-Time Calculations

| Metric | Start | End | Formula |
|---|---|---|---|
| Call start → voice agent ready | `callStartedAt` | `create_voice_agent_end` | `end - start` |
| Voice agent ready → greeting trigger sent | `create_voice_agent_end` | `greeting_trigger_send` | **INVALID** — greeting is sent INSIDE createVoiceAgent. Do not use this pairing. |
| Voice agent ready → greeting trigger sent | `greeting_trigger_send` | — | Greeting is sent DURING createVoiceAgent execution; the only valid measurement is greeting_trigger_send - callStartedAt or greeting_trigger_send - gemini_session_ready |
| Greeting trigger sent → first Gemini audio | `greeting_trigger_send` | `firstGeminiAudioAt` | `firstGeminiAudioAt - greeting_trigger_send_ts` |
| First Gemini audio → first audio queued | `firstGeminiAudioAt` | `firstAudioQueuedForExotel` | `firstAudioQueuedForExotel - firstGeminiAudioAt` |
| First audio queued → first audio sent to WS | `firstAudioQueuedForExotel` | `firstAudioSentToExotelWebsocket` | `firstAudioSentToExotelWebsocket - firstAudioQueuedForExotel` |
| Call start → first audio delivered to Exotel | `callStartedAt` | `firstAudioQueuedForExotel` | `firstAudioQueuedForExotel - callStartedAt` |

---

## Tests Needed

### Unit Tests (no real Exotel calls)

1. **`greeting_trigger_timing.test.js`**: Verify `greeting_trigger_send` and `greeting_trigger_send_completed` timestamps are logged with callId, in correct order, during `createVoiceAgent()`.

2. **`first_audio_timing.test.js`**: Verify `firstGeminiAudioAt` is set only once on first `onAudio()` callback with `inlineData?.data`, and `firstAudioQueuedForExotel` is set only once after `queueAudioForExotel()`.

3. **`audio_queue_to_websocket_timing.test.js`**: Verify `firstAudioSentToExotelWebsocket` is set only once when `exotelClient.sendOneAudioChunk()` actually calls `ws.send()`.

4. **`timing_order.test.js`**: Verify timestamps are monotonically non-decreasing: `callStartedAt <= gemini_session_ready <= greeting_trigger_send <= greeting_trigger_send_completed <= firstGeminiAudioAt <= firstAudioQueuedForExotel <= firstAudioSentToExotelWebsocket`.

---

## Limitations

1. **Cannot measure "customer-heard" latency** — requires Exotel playback acknowledgement, which does not exist in this codebase. `first_audio_sent_to_exotel_websocket` measures when bytes are written to the WebSocket, not when the customer hears them.

2. **`Date.now()` wall clock** — not monotonic; system clock adjustments could cause non-monotonic measurements. Acceptable for diagnostics but not for precise sub-millisecond measurements.

3. **Mock sessions in tests** do not actually send audio over WebSocket; `sendOneAudioChunk` timestamp can only be verified via mocked `ws.send`.

4. **`firstAudioDeliveredAt` → `firstAudioQueuedForExotel` rename** — any external consumers referencing the old state variable name will break. Need to check for references outside `exotelCall.js`.

5. **`exotelStartReceived` vs `callStartedAt`** — `callStartedAt` is set at WebSocket connection (line 245), while `exotel_start_event` is logged at line 940 when the "start" event arrives. These may differ slightly; the plan uses `callStartedAt` as the call start anchor since it's set first.

---

## Implementation Order

1. Add `gemini_session_ready` timestamp to `geminiLive.js`
2. Add `callSid` to `first_gemini_audio_received` log in `exotelCall.js`
3. Rename `firstAudioDeliveredAt` → `firstAudioQueuedForExotel` in `exotelCall.js`; add `callSid` to its log
4. Add `callSid` to `first_audio_sent_to_exotel_websocket` log in `exotelClient.js`
5. Create `greeting_latency_timing.test.js` with unit tests for all seven events
6. Run regression tests

---

## Files NOT Modified

- `backend/agent/voiceAgent.js` — greeting trigger timestamps already correct; no changes needed
- `backend/transports/exotel/exotelStream.js` — existing timing logs already correct; no changes needed
