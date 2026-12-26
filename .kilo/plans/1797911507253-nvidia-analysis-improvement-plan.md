# NVIDIA Analysis Provider Improvement Plan

## Overview
This plan addresses the NVIDIA analysis provider timeout/reliability issues, upgrades to Nemotron 3 Super model, improves timeout/fallback logic, and fixes language detection/test-ride booking issues.

## Root Cause Analysis

### 1. NVIDIA 30-Second Timeout Root Cause
**File:** `backend/services/callAnalysis.js`

**Root Causes:**
1. **Default timeout of 30s** (`NVIDIA_ANALYSIS_TIMEOUT_MS=30000`) is the hardcoded axios timeout
2. **No retry with exponential backoff** - only single 2s retry
3. **No cancellation token/abort controller** - requests hang indefinitely
4. **No connection pooling** - new axios instance per request
5. **No circuit breaker** - repeated failures to unavailable provider
6. **Fallback chain execution time** - NVIDIA timeout (30s) + retries before Gemini fallback

**Evidence from logs:**
- NVIDIA request takes ~30s before timeout
- Then falls back to Gemini (additional time)
- Total analysis time often exceeds 45s

### 2. Current NVIDIA Model
- **Configured:** `nvidia/nemotron-3.5-super-vl-120b-a12b` (from `.env`)
- **Endpoint:** `https://integrate.api.nvidia.com/v1/chat/completions`
- **Model ID format:** NVIDIA NGC model registry format

### 3. Language Detection Issue (Kannada → Hindi)
**File:** `backend/services/language/detector.js`

**Root Cause:**
- Lines 313-324: Hindi/Marathi disambiguation uses script scoring + discriminators
- Devanagari script shared by Hindi and Marathi
- Short utterances (< 4 words) in Devanagari default to Hindi
- **Lines 401-412:** Short phrases (< 4 words) in Hindi/Marathi return `INSUFFICIENT_EVIDENCE` but this check happens AFTER confidence determination
- **Lines 378-396:** Disambiguation logic has edge cases where Hindi wins without sufficient discriminators

### 4. Test Ride Booking Issue
**Current State:**
- `demo_visit_confirmed` outcome exists in analysis
- `endCall` tool in `geminiLive.js` supports `demo_visit_confirmed` reason
- **BUT:** No actual booking execution flow - only records outcome
- No integration with actual booking system/calendar API
- AI says "demo visit confirmed" but no action taken

---

## Implementation Plan

### Phase 1: NVIDIA Timeout & Reliability Fixes

#### 1.1 Add AbortController Support to NVIDIA Request
```javascript
// In generateNVIDIAContent()
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

try {
  const response = await axios.post(url, data, {
    signal: controller.signal,
    // ... other config
  });
} finally {
  clearTimeout(timeoutId);
}
```

#### 1.2 Exponential Backoff Retry Logic
```javascript
const MAX_RETRIES = 2;
const BASE_DELAY_MS = 1000;
for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
  try { return await attemptRequest(); }
  catch (error) {
    if (attempt === MAX_RETRIES || !isRetryable(error)) throw error;
    await sleep(BASE_DELAY_MS * Math.pow(2, attempt - 1));
  }
}
```

#### 1.3 Add Circuit Breaker Pattern
```javascript
// Track consecutive failures, skip NVIDIA after 3 consecutive failures for 5 minutes
const circuitBreaker = { failures: 0, lastFailure: 0, isOpen: false };
```

#### 1.4 Reduce Default Timeout
- Change `NVIDIA_ANALYSIS_TIMEOUT_MS` default from 30000 → 15000ms
- Add per-request timeout override capability

#### 1.6 Connection Pooling
```javascript
const nvidiaAxios = axios.create({
  baseURL: 'https://integrate.api.nvidia.com/v1',
  timeout: 15000,
  httpAgent: new http.Agent({ keepAlive: true, maxSockets: 5 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 5 }),
});
```

### Phase 2: Nemotron 3 Super Model Integration

#### 2.1 Model Verification
**Target Model:** `nvidia/nemotron-3-super-120b-a55b` (Nemotron 3 Super)
**Alternative:** `nvidia/nemotron-3-super-120b-a55b:free` (if free tier available)

**Verification Steps:**
1. Check NVIDIA NGC catalog for model availability
2. Test API call with model ID `nvidia/nemotron-3-super-120b-a55b`
2. Verify response format compatibility
3. Test with multilingual transcripts (Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi)

**Expected Model ID Format:** `nvidia/nemotron-3-super-120b-a55b` (NVIDIA NGC format)

#### 2.2 Multilingual Quality Evaluation
Test transcripts in:
- Kannada (kn)
- Hindi (hi)  
- Tamil (ta)
- Telugu (te)
- Malayalam (ml)
- Marathi (mr)
- English (en)

**Evaluation Criteria:**
- Analysis accuracy (interest status, outcome, summary quality)
- Language detection in analysis output
- JSON format compliance
- Latency comparison vs nemotron-3.5-super

### Phase 3: Timeout & Fallback Improvements

#### 3.1 Configurable Timeouts
```javascript
// New env vars
NVIDIA_ANALYSIS_TIMEOUT_MS=15000    // Reduced from 30000
NVIDIA_MAX_RETRIES=2
NVIDIA_RETRY_BASE_DELAY_MS=1000
NVIDIA_CIRCUIT_BREAKER_THRESHOLD=3
NVIDIA_CIRCUIT_BREAKER_RESET_MS=300000
```

#### 3.2 Fast Fallback Logic
- NVIDIA timeout (15s) → immediate fallback to Gemini
- Track provider health metrics
- Log: provider, model, elapsed time, error, fallback used

#### 3.3 Improved Fallback Chain Logging
```javascript
console.log(`[ANALYSIS] Provider: ${provider}, Model: ${model}, Elapsed: ${elapsedMs}ms, Fallback: ${fallbackUsed ? 'yes' : 'no'}, Error: ${error?.message}`);
```

### Phase 4: Language Detection Fixes

#### 4.1 Fix Kannada → Hindi Switching
**Root cause location:** `backend/services/language/detector.js` lines 378-396

**Fix:** Strengthen Hindi/Marathi disambiguation for short utterances
- Add more Hindi-specific discriminators
- Require minimum discriminator count for short phrases
- Improve confidence threshold for short Devanagari phrases

#### 4.2 Fix Short Phrase Handling
Current issue: Short phrases (< 4 words) in Devanagari script get classified as Hindi even with low confidence.

**Fix:** Apply the short-phrase guard (lines 401-412) EARLIER in the pipeline, before confidence determination.

### Phase 5: Test Ride Booking Implementation

#### 5.1 Actual Booking Flow
Current: `demo_visit_confirmed` only records outcome
Need: Actual booking API integration

**Implementation:**
1. Add `bookTestRide` function in `exotelCall.js` or new service
2. Integrate with CRM/calendar API (or stub for now)
3. On `demo_visit_confirmed` outcome:
   - Call booking API with customer details
   - Store booking reference in call record
   - Confirm to customer via AI response

### Phase 6: Language Switching Fix

**Problem:** Incorrect Kannada → Hindi switching during conversation

**Root Cause:** Language detector called on each transcript flush; short AI responses in Devanagari can trigger Hindi classification.

**Fix Options:**
1. Only run language detection on CUSTOMER transcripts (not AI)
2. Require minimum word count before switching
3. Add hysteresis - require 2 consecutive detections before switch
4. Track language per speaker separately

---

## Files to Modify

| File | Changes |
|------|---------|
| `backend/services/callAnalysis.js` | NVIDIA timeout, retry, circuit breaker, fallback logging |
| `backend/.env` | Update model to Nemotron 3 Super, new timeout configs |
| `backend/services/language/detector.js` | Fix Hindi/Marathi disambiguation, short phrase handling |
| `backend/services/callAnalysis.js` | Add circuit breaker, exponential backoff, connection pooling |
| `backend/services/gemini/geminiLive.js` | Only run language detection on CUSTOMER transcripts |
| `backend/services/exotel/exotelCall.js` | Add test ride booking execution flow |
| `backend/.env` | Update NVIDIA model, add timeout configs |

---

## Test Plan

### NVIDIA Integration Tests
1. **Timeout Test:** Verify NVIDIA request times out at configured ms
2. **Retry Test:** Verify exponential backoff on 5xx errors
3. **Circuit Breaker:** Verify opens after 3 failures, resets after 5min
4. **Fallback Test:** NVIDIA failure → Gemini fallback within 20s total
5. **Model Test:** Nemotron 3 Super returns valid JSON analysis

### Language Detection Tests
1. **Kannada Detection:** `"ನಮಸ್ಕಾರ, E4 Pro ವೆಚ್ಚ ಎಷ್ಟು?"` → `kn`
2. **Hindi Detection:** `"मुझे E4 Pro की कीमत जाननी है"` → `hi`
3. **Mixed:** `"ಹೌದು, test ride book ಮಾಡಬೇಕು"` → `kn` (not hi)
3. **Short phrase:** `"ಹೌದು"` → `INSUFFICIENT_EVIDENCE` (not `hi`)
4. **Hindi/Marathi disambiguation:** `"यह अच्छा है"` → `hi` (with discriminators)

### Fallback Chain Tests
1. NVIDIA timeout → Gemini fallback < 20s total
2. NVIDIA auth failure → immediate Gemini fallback
3. All models fail → clear error message

### Test Ride Booking Tests
1. `demo_visit_confirmed` outcome → booking API called
2. Booking reference stored in call record
3. AI confirms booking details to customer

---

## Risk Assessment

| Risk | Impact | Mitigation |
|------|--------|------------|
| Nemotron 3 Super unavailable on NVIDIA API | High | Fallback to nemotron-3.5-super, log warning |
| Indian language quality poor on Nemotron 3 Super | Medium | Evaluate quality, fallback to Gemini if poor |
| Language detector regression | Medium | Existing tests + new tests for fixes |
| Test ride booking API unavailable | Low | Graceful degradation - record outcome only |

---

## Timeline

| Phase | Tasks | Duration |
|-------|-------|----------|
| Phase 1 | NVIDIA timeout/reliability fixes | 2-3 hours |
| Phase 2 | Nemotron 3 Super integration & testing | 3-4 hours |
| Phase 3 | Timeout/fallback improvements | 2 hours |
| Phase 4 | Language detection fixes | 2-3 hours |
| Phase 5 | Test ride booking implementation | 3-4 hours |
| Phase 6 | Language switching fix in geminiLive.js | 1-2 hours |
| **Total** | | **15-19 hours** |

---

## Questions for Clarification

1. **Nemotron 3 Super Model ID:** Should I use `nvidia/nemotron-3-super-120b-a55b` or `nvidia/nemotron-3-super-120b-a55b:free`? The current config uses `nvidia/nemotron-3.5-super-vl-120b-a12b`.

2. **Booking API:** Is there an existing CRM/calendar API for test ride booking, or should I create a stub/mock implementation?

3. **Language Switching Priority:** Should I prevent ALL mid-conversation language switches, or only prevent switches from Kannada to Hindi?

4. **Fallback Priority:** Should NVIDIA remain primary with faster timeout, or should Gemini become primary with NVIDIA as optional enhancement?

---

## Plan File Location

Will save as: `.kilo/plans/1797911507253-nvidia-analysis-improvement-plan.md`