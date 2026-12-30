// ============================================================
// CALL ANALYSIS
// ============================================================
// Analyzes completed calls and maintains customer history.
// Post-call analysis: Gemini (primary + fallback chain)
// Customer memory merge: deterministic Node.js (no external API)
// ============================================================

const {
  GoogleGenAI,
} = require("@google/genai");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// ============================================================
// Centralized provider/model configuration
// ============================================================
// All analysis models are defined here for easy maintenance.
// To add/remove models, update this section only.
//
// NVIDIA NOTE:
// The model nvidia/nemotron-3-super-120b-a12b reached end of life
// on 2026-10-03 and returns HTTP 410. Verified via live API test.
// Newer NVIDIA models (nvidia/nemotron-3.5-lightning-30b-a3b,
// nvidia/nemotron-3.5-super-vl-120b-a12b) return HTTP 200 at the
// integrate.api.nvidia.com/v1 endpoint when called with the correct
// publisher-prefixed model ID. NVIDIA integration code remains in
// place (generateNVIDIAContent + circuit breaker). To activate a
// verified NVIDIA model, set NVIDIA_ANALYSIS_MODEL to the verified
// model ID and add the entry back to ACTIVE_ANALYSIS_CHAIN.
// Do not invent a replacement model ID — verify with NVIDIA first.
//
// GEMINI NOTE:
// gemini-3.8-flash and gemini-3.6-flash consistently return errors
// (UNKNOWN/timeout) in live testing. gemini-3.5-flash-lite is the
// only verified working model and is set as primary.
// ============================================================

// NVIDIA configuration (integration retained, not in active chain)
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_ANALYSIS_MODEL = process.env.NVIDIA_ANALYSIS_MODEL || null;
const NVIDIA_ANALYSIS_TIMEOUT_MS =
  parseInt(process.env.NVIDIA_ANALYSIS_TIMEOUT_MS, 10) || 12000;
const NVIDIA_MAX_RETRIES =
  parseInt(process.env.NVIDIA_MAX_RETRIES, 10) || 1;
const NVIDIA_RETRY_BASE_DELAY_MS =
  parseInt(process.env.NVIDIA_RETRY_BASE_DELAY_MS, 10) || 1000;
const NVIDIA_CIRCUIT_BREAKER_THRESHOLD =
  parseInt(process.env.NVIDIA_CIRCUIT_BREAKER_THRESHOLD, 10) || 3;
const NVIDIA_CIRCUIT_BREAKER_RESET_MS =
  parseInt(process.env.NVIDIA_CIRCUIT_BREAKER_RESET_MS, 10) || 300000;

// Circuit breaker state
const nvidiaCircuitBreaker = {
  failures: 0,
  lastFailure: 0,
  isOpen: false,
};

function checkNVIDIACircuitBreaker() {
  if (nvidiaCircuitBreaker.isOpen) {
    const elapsed = Date.now() - nvidiaCircuitBreaker.lastFailure;
    if (elapsed >= NVIDIA_CIRCUIT_BREAKER_RESET_MS) {
      // Reset circuit breaker
      nvidiaCircuitBreaker.failures = 0;
      nvidiaCircuitBreaker.isOpen = false;
      console.log("[NVIDIA] Circuit breaker reset, allowing requests");
      return false;
    }
    return true;
  }
  return false;
}

function recordNVIDIAFailure() {
  nvidiaCircuitBreaker.failures++;
  nvidiaCircuitBreaker.lastFailure = Date.now();
  if (nvidiaCircuitBreaker.failures >= NVIDIA_CIRCUIT_BREAKER_THRESHOLD) {
    nvidiaCircuitBreaker.isOpen = true;
    console.warn(
      `[NVIDIA] Circuit breaker opened after ${nvidiaCircuitBreaker.failures} consecutive failures. Will retry after ${NVIDIA_CIRCUIT_BREAKER_RESET_MS}ms.`
    );
  }
}

function recordNVIDIASuccess() {
  if (nvidiaCircuitBreaker.failures > 0) {
    nvidiaCircuitBreaker.failures = 0;
    nvidiaCircuitBreaker.isOpen = false;
    console.log("[NVIDIA] Circuit breaker closed, successes recorded");
  }
}

// NVIDIA axios instance is created lazily inside generateNVIDIAContent()
// so that axios is not a hard dependency when NVIDIA is not in the
// active analysis chain.
let nvidiaAxios = null;

function getNvidiaAxios() {
  if (!nvidiaAxios) {
    const axios = require("axios");
    nvidiaAxios = axios.create({
      baseURL: "https://integrate.api.nvidia.com/v1",
      timeout: NVIDIA_ANALYSIS_TIMEOUT_MS,
      httpAgent: new (require("http").Agent)({ keepAlive: true, maxSockets: 5 }),
      httpsAgent: new (require("https").Agent)({ keepAlive: true, maxSockets: 5 }),
    });

    nvidiaAxios.interceptors.response.use(
      (response) => response,
      (error) => {
        return Promise.reject(error);
      },
    );
  }
  return nvidiaAxios;
}

// Gemini Configuration
// gemini-3.5-flash-lite is the only verified working model.
// gemini-3.8-flash and gemini-3.6-flash consistently return errors
// in live testing and are kept as fallbacks only if NVIDIA is added.
const GEMINI_PRIMARY_MODEL =
  process.env.GEMINI_ANALYSIS_MODEL ||
  "gemini-3.5-flash-lite";

const GEMINI_FALLBACK_MODELS = (
  process.env.GEMINI_ANALYSIS_FALLBACK_MODELS ||
  "gemini-3.8-flash,gemini-3.6-flash"
)
  .split(",")
  .map((model) => model.trim())
  .filter(Boolean);

// Active analysis chain: gemini-3.5-flash-lite primary, then fallbacks.
// Active analysis chain: NVIDIA primary, then Gemini fallbacks.
// NVIDIA model nvidia/nemotron-3.5-lightning-30b-a3b verified working
// via live API test (30/30 attempts, HTTP 200, valid JSON).
// Requires chat_template_kwargs.enable_thinking=false for production.
const ACTIVE_ANALYSIS_CHAIN = [
  { provider: "nvidia", model: NVIDIA_ANALYSIS_MODEL },
  { provider: "gemini", model: GEMINI_PRIMARY_MODEL },
  ...GEMINI_FALLBACK_MODELS.map((model) => ({ provider: "gemini", model })),
].filter((entry) => entry.model);

const ANALYSIS_FALLBACK_CHAIN = ACTIVE_ANALYSIS_CHAIN;

const ANALYSIS_TIMEOUT_MS = 15000;

// Customer Profile is now deterministic Node.js merge (no external API call)
// Kept for compatibility with existing exports

const VALID_OUTCOMES = [
  "normal",
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "no_response",
];

const VALID_INTEREST_SCORES = [
  // Valid interest score range 0-100
];

const VALID_INTEREST_STATUSES = [
  "interested",
  "not_interested",
  "uncertain",
];

const VALID_LANGUAGES = [
  "Kannada",
  "English",
  "Hindi",
  "Tamil",
  "Telugu",
  "Malayalam",
  "Marathi",
  "Bengali",
  "Gujarati",
  "Punjabi",
  "Odia",
  "Assamese",
  "Konkani",
  "Urdu",
  "Kannada-English",
  "Hindi-English",
  "Tamil-English",
  "Telugu-English",
  "Malayalam-English",
  "Marathi-English",
  "Bengali-English",
  "Kannada-Hindi-English",
  "Other",
];

// ============================================================
// GEMINI REQUEST (used for fallback)
// ============================================================

async function generateGeminiContent({
  model,
  contents,
  operationName,
  timeoutMs = 30000,
  maxRetries = 1,
}) {
  for (
    let attempt = 1;
    attempt <= maxRetries;
    attempt++
  ) {
    try {
      console.log(
        `Gemini ${operationName} request: model=${model}, attempt=${attempt}`,
      );

      const response =
        await Promise.race([
          ai.models.generateContent({
            model,
            contents,
          }),

          new Promise((_, reject) => {
            setTimeout(
              () =>
                reject(
                  new Error(
                    `Gemini ${operationName} API call timed out after ${timeoutMs}ms`,
                  ),
                ),
              timeoutMs,
            );
          }),
        ]);

      return response;
    } catch (error) {
      const message =
        error?.message || "";

      const code =
        error?.code ||
        error?.status ||
        error?.response?.status;

      const retryable =
        code === 429 ||
        code === 500 ||
        code === 502 ||
        code === 503 ||
        code === 504 ||
        message
          .toLowerCase()
          .includes("timed out") ||
        message
          .toLowerCase()
          .includes("high demand") ||
        message
          .toLowerCase()
          .includes("temporarily unavailable") ||
        message
          .toLowerCase()
          .includes("unavailable");

      console.error(
        `Gemini ${operationName} failed: model=${model}, attempt=${attempt}, retryable=${retryable}`,
      );

      if (error?.response?.data) {
        console.error(
          JSON.stringify(
            error.response.data,
          ),
        );
      } else {
        console.error(
          message,
        );
      }

      if (
        !retryable ||
        attempt >= maxRetries
      ) {
        throw error;
      }

      const delay =
        2000 * attempt;

      console.warn(
        `Retrying Gemini ${operationName} in ${delay}ms...`,
      );

      await new Promise(
        (resolve) =>
          setTimeout(
            resolve,
            delay,
          ),
      );
    }
  }

  throw new Error(
    `Gemini ${operationName} failed.`,
  );
}

// ============================================================
// NVIDIA REQUEST (Primary)
// ============================================================

async function generateNVIDIAContent({
  model,
  contents,
  operationName,
  timeoutMs = NVIDIA_ANALYSIS_TIMEOUT_MS,
  maxRetries = NVIDIA_MAX_RETRIES,
}) {
  if (!NVIDIA_API_KEY) {
    throw new Error("NVIDIA_API_KEY not configured");
  }

  // Check circuit breaker before attempting
  if (checkNVIDIACircuitBreaker()) {
    throw new Error("NVIDIA circuit breaker is open, skipping to fallback");
  }

  const startTime = Date.now();
  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const attemptStartTime = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      console.log(
        `[NVIDIA] ${operationName} request: model=${model}, attempt=${attempt}/${maxRetries}, timeout=${timeoutMs}ms`
      );

      const response = await getNvidiaAxios().post(
        "/chat/completions",
        {
          model,
          messages: [{ role: "user", content: contents }],
          temperature: 0.1,
          max_tokens: 2048,
          top_p: 0.95,
          stream: false,
          chat_template_kwargs: { enable_thinking: false },
        },
        {
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${NVIDIA_API_KEY}`,
            "Content-Type": "application/json",
          },
        },
      );

      clearTimeout(timeoutId);

      const text = response.data.choices?.[0]?.message?.content;
      if (!text) {
        throw new Error("Empty NVIDIA response");
      }

      const elapsedMs = Date.now() - attemptStartTime;
      const totalElapsedMs = Date.now() - startTime;
      recordNVIDIASuccess();

      console.log(
        `[NVIDIA] ${operationName} success: model=${model}, attempt=${attempt}, elapsed=${elapsedMs}ms, totalElapsed=${totalElapsedMs}ms`
      );

      return { text };
    } catch (error) {
      clearTimeout(timeoutId);

      const message = error?.message || "";
      const status = error?.response?.status;
      const code = error?.code;
      const elapsedMs = Date.now() - attemptStartTime;
      const totalElapsedMs = Date.now() - startTime;

      // Don't retry on auth failures
      if (status === 401 || status === 403) {
        console.error(
          `[NVIDIA] ${operationName} authentication failed (status=${status}). Will fall back to Gemini.`
        );
        throw error;
      }

      const isAborted = error?.name === "AbortError" || code === "ECONNABORTED";
      const isTimeout =
        isAborted ||
        message.toLowerCase().includes("timed out") ||
        message.toLowerCase().includes("timeout");

      const retryable =
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        isTimeout;

      console.error(
        `[NVIDIA] ${operationName} failed: model=${model}, attempt=${attempt}/${maxRetries}, status=${status}, code=${code}, elapsed=${elapsedMs}ms, retryable=${retryable}, error=${message}`
      );

      if (error?.response?.data) {
        console.error(
          `[NVIDIA] Response data: ${JSON.stringify(error.response.data)}`
        );
      } else {
        console.error(message);
      }

      lastError = error;

      if (!retryable || attempt >= maxRetries) {
        recordNVIDIAFailure();
        const totalElapsedMs = Date.now() - startTime;
        console.warn(
          `[NVIDIA] ${operationName} exhausted retries: model=${model}, attempts=${attempt}, totalElapsed=${totalElapsedMs}ms. Falling back to next provider.`
        );
        throw error;
      }

      // Exponential backoff: 1s, 2s, 4s, ...
      const delay = NVIDIA_RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
      console.warn(
        `[NVIDIA] Retrying in ${delay}ms... (attempt ${attempt + 1}/${maxRetries})`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  // All retries exhausted
  const totalElapsedMs = Date.now() - startTime;
  console.error(
    `[NVIDIA] ${operationName} all retries failed: model=${model}, totalElapsed=${totalElapsedMs}ms`
  );
  throw lastError;
}

// ============================================================
// ANALYSIS FALLBACK CHAIN: NVIDIA -> Gemini chain
// ============================================================

async function generateAnalysisContent(
  contents,
) {
  let lastError = null;
  const totalStartTime = Date.now();

  for (let index = 0; index < ANALYSIS_FALLBACK_CHAIN.length; index++) {
    const entry = ANALYSIS_FALLBACK_CHAIN[index];
    const { provider, model } = entry;
    const attemptStartTime = Date.now();

    try {
      let response;
      if (provider === "nvidia") {
        response = await generateNVIDIAContent({
          model,
          contents,
          operationName: "analysis",
          timeoutMs: NVIDIA_ANALYSIS_TIMEOUT_MS,
          maxRetries: NVIDIA_MAX_RETRIES,
        });
      } else {
        response = await generateGeminiContent({
          model,
          contents,
          operationName: "analysis",
          timeoutMs: ANALYSIS_TIMEOUT_MS,
          maxRetries: 1,
        });
      }

      return {
        ...response,
        provider,
        model,
        totalElapsedMs: Date.now() - totalStartTime,
      };
    } catch (error) {
      const elapsedMs = Date.now() - attemptStartTime;
      const totalElapsedMs = Date.now() - totalStartTime;

      lastError = error;

      console.error(
        `[ANALYSIS] Provider: ${provider}, Model: ${model}, Elapsed: ${elapsedMs}ms, TotalElapsed: ${totalElapsedMs}ms, Error: ${error?.message || error}`,
      );

      const nextEntry = ANALYSIS_FALLBACK_CHAIN[index + 1];
      if (nextEntry) {
        console.warn(
          `[ANALYSIS] ${provider.toUpperCase()} model ${model} failed after ${elapsedMs}ms. Falling back to ${nextEntry.provider}/${nextEntry.model}.`
        );
      }
    }
  }

  const totalElapsedMs = Date.now() - totalStartTime;
  console.error(
    `[ANALYSIS] All providers failed after ${totalElapsedMs}ms. Last error: ${lastError?.message || lastError}`,
  );

  throw lastError ||
    new Error(
      "All analysis models (NVIDIA + Gemini chain) failed.",
    );
}



// ============================================================
// JSON EXTRACTION
// ============================================================

function extractJsonFromResponse(
  text,
) {
  if (
    !text ||
    typeof text !==
      "string"
  ) {
    throw new Error(
      "Empty or invalid response from AI",
    );
  }

  const trimmed =
    text.trim();

  const jsonMatch =
    trimmed.match(
      /```(?:json)?\s*([\s\S]*?)\s*```/,
    );

  if (jsonMatch) {
    return jsonMatch[1].trim();
  }

  return trimmed;
}

// ============================================================
// CURRENT INDIA TIME
// ============================================================

function getCurrentIndiaTime() {
  const now =
    new Date();

  return new Intl.DateTimeFormat(
    "en-CA",
    {
      timeZone:
        "Asia/Kolkata",
      year:
        "numeric",
      month:
        "2-digit",
      day:
        "2-digit",
      hour:
        "2-digit",
      minute:
        "2-digit",
      second:
        "2-digit",
      hour12:
        false,
    },
  ).format(now);
}

// ============================================================
// CUSTOMER NAME CLEANUP
// ============================================================

function cleanAnalysisCustomerName(
  name,
) {
  if (
    typeof name !==
    "string"
  ) {
    return null;
  }

  const cleanName =
    name.trim();

  if (!cleanName) {
    return null;
  }

  const invalidNames =
    new Set([
      "unknown",
      "unknown customer",
      "customer",
      "none",
      "null",
      "not sure",
      "not known",
      "don't know",
      "dont know",
      "no name",
    ]);

  if (
    invalidNames.has(
      cleanName.toLowerCase(),
    )
  ) {
    return null;
  }

  return cleanName;
}

// ============================================================
// ANALYZE CALL
// ============================================================

async function analyzeCall(
  conversation,
) {
  if (
    !conversation ||
    conversation.length === 0
  ) {
    return {
      customerName:
        null,

      summary:
        "No conversation was recorded.",

      language:
        null,

      interestStatus:
        "uncertain",

      callOutcome:
        "no_response",

      followUpRequired:
        false,

      callbackDate:
        null,

      callbackTime:
        null,

      callbackReason:
        null,

      nextAction:
        null,
    };
  }

  const conversationText =
    conversation
      .map(
        (message) => {
          const speaker =
            message.type ===
            "user"
              ? "Customer"
              : "AI Sales Assistant";

          return `${speaker}: ${message.text}`;
        },
      )
      .join("\n");

  const currentIndiaTime =
    getCurrentIndiaTime();

  const prompt = `
You are a STRICT call analysis system for an AI voice representative
for Tejo EV.

Analyze ONLY the CURRENT phone conversation below.

Do not use previous calls.
Do not use CRM history.
Do not infer facts that are not present in this conversation.

Return ONLY valid JSON.

The JSON must contain exactly these fields:

{
  "customerName": null,
  "summary": "Three short lines summarizing this call",
  "language": "Main language or mixed language used by the customer",
  "interestStatus": "interested | not_interested | uncertain",
  "callOutcome": "normal | callback_requested | demo_visit_confirmed | not_interested | no_response",
  "followUpRequired": false,
  "callbackDate": null,
  "callbackTime": null,
  "callbackReason": null,
  "nextAction": "Recommended next action"
}

============================================================
CUSTOMER NAME
============================================================

Use a name ONLY when the customer explicitly provides their name.

Never guess the customer's name.

Never use the phone number as the name.

Never use a model name as the customer name.

============================================================
LANGUAGE CLASSIFICATION
============================================================

Identify the language actually used by the CUSTOMER.

Do not classify the language from the AI assistant's speech.

If the customer uses Kannada mixed with English,
return:

"Kannada-English"

If the customer uses Hindi mixed with English,
return:

"Hindi-English"

If the customer clearly uses Kannada, Hindi and English,
return:

"Kannada-Hindi-English"

If the customer uses mostly one language,
return that language.

Do not automatically classify a mixed Bangalore conversation
as Hindi merely because some words resemble Hindi.

The customer's actual spoken language is more important than
isolated words.

EXAMPLES:
- Customer speaks only Kannada, agent speaks Kannada:
  Return "Kannada" (NOT "Kannada-Hindi-English")
- Customer speaks only Kannada, agent speaks English:
  Return "Kannada" (NOT "Kannada-English")
- Customer speaks Kannada + English, agent speaks Kannada:
  Return "Kannada-English"
- Customer speaks only Hindi:
  Return "Hindi"

============================================================
SUMMARY
============================================================

Provide exactly three short lines.

Capture:

- What the customer wanted
- Models/products/competitors discussed
- Important questions, objections or next action

Do not invent information.

If the customer repeatedly asks about range, battery, price,
features, models, competitors, comparisons or specifications,
include that in the summary.

============================================================
INTEREST CLASSIFICATION
============================================================

Use ONLY the CURRENT conversation.

IMPORTANT:

A customer does NOT need to say:

"I want to buy."

to be considered interested.

Classify as "interested" when the customer demonstrates
meaningful product or purchase exploration.

Examples of INTERESTED behavior:

- Asking about a Tejo EV model
- Asking about price
- Asking about range
- Asking about battery
- Asking about specifications
- Asking about features
- Asking which model is suitable
- Comparing Tejo EV with Ather
- Comparing Tejo EV with Simple One
- Comparing Tejo EV with iQube
- Asking differences between EV models
- Asking about a competitor and then comparing with Tejo EV
- Asking about a test ride/demo
- Asking about showroom availability
- Asking about purchase process
- Asking about variants
- Asking about charging
- Asking multiple product questions
- Continuing the conversation to understand the product

These behaviors indicate PRODUCT EXPLORATION.

Product exploration should normally be classified as:

"interested"

even when purchase timing is unknown.

Use "uncertain" when the evidence is genuinely insufficient.

Examples:

- Customer gives a vague response without discussing a product.
- Customer only says hello/goodbye.
- Customer gives insufficient information.
- Conversation contains no meaningful customer intent.

Use "not_interested" ONLY when the customer clearly rejects
the product/service or future sales contact.

Examples:

- "I am not interested."
- "Don't call me."
- "I don't want an EV."
- "No requirement."
- "Remove my number."
- "Please don't contact me again."

Never classify a customer as not_interested merely because
they did not commit to purchase.

============================================================
CALL OUTCOME
============================================================

"callback_requested":

Use ONLY when the customer clearly asks for a future callback.

Examples:

- "Call me later."
- "Two minutes later call me."
- "Tomorrow call me."
- "I will talk later, call me back."
- "Please call me after work."

"demo_visit_confirmed":

Use when the customer explicitly confirms a demo,
test ride or showroom visit.

"not_interested":

Use when the customer explicitly rejects future sales contact.

"no_response":

Use only when the call clearly ended because the customer
stopped responding.

"normal":

Use for all other completed conversations.

IMPORTANT:

Asking product questions is NOT a "normal/no-interest" signal.

A customer can have:

interestStatus = "interested"

and:

callOutcome = "normal"

when they are exploring but did not request a callback,
demo or purchase action.

============================================================
FOLLOW-UP
============================================================

Set:

followUpRequired = true

ONLY when a concrete future action is required,
especially an explicit callback request from the customer.

Normal product exploration does NOT automatically mean
followUpRequired = true.

Examples of EXPLICIT callback requests (followUpRequired = true):

- "Call me later."
- "Two minutes later call me."
- "Tomorrow call me."
- "I will talk later, call me back."
- "Please call me after work."
- "Ask your sales executive to call me."
- "Have someone contact me about the discount."
- "I want to speak with your representative."
- "Please call me back with the price."
- "Call me when you have the discount details."
- "Send me the details and call me."

Kannada callback requests (followUpRequired = true):

- "Callback maadthiri." (Request callback)
- "Nimma numberge kiri." (Call my number)
- "Nanna numberge kiri." (Call my number)
- "Nimma sales executivege helu." (Tell your sales executive)
- "Nimma numbere kiri madi." (Call my number please)
- "Shukravara kiri." (Call on Friday)
- "Nale kiri." (Call tomorrow)

Kannada-English mixed callback requests (followUpRequired = true):

- "Call me tomorrow."
- "Callback maadthiri tomorrow."
- "Nimma executivege contact maadthiri."

Examples that are NOT callback requests (followUpRequired = false):

- Customer asks about price, range, battery (product exploration only).
- Customer says "I'll think about it" without asking for a callback.
- Customer mentions a showroom or sales executive but does not ask to be contacted.
- Customer says "I'll visit the showroom" without requesting a call.
- Customer says "Maybe later" without asking for a callback.
- Customer says "Not interested" or asks not to be called again.
- Agent says "I will call you later" but customer did not ask for a callback.

CRITICAL: callback_requested means the CUSTOMER asked to be contacted. If the agent offered to call but the customer did not request it, callOutcome must be "normal" and followUpRequired must be false.

If the customer explicitly asks for a callback,
followUpRequired MUST be true and nextAction MUST describe the follow-up.

If followUpRequired = false:
- nextAction MUST be null
- Do NOT suggest follow-up actions
- Do NOT suggest future callbacks
- Product exploration without callback request = no next action

If followUpRequired = true:
- nextAction should describe the specific follow-up needed
- Examples: "Callback requested for tomorrow", "Demo visit scheduled", etc.

============================================================
CALLBACK DATE/TIME
============================================================

Use India time.

Current India time:

${currentIndiaTime}

callbackDate format:

YYYY-MM-DD

callbackTime format:

HH:mm

If the customer gives a clear relative time,
calculate it from the current India time.

Examples:

"after two minutes"

"after 30 minutes"

"tomorrow morning"

"today evening"

Only calculate when the request is sufficiently clear.

Do NOT invent a callback time.

If no callback is requested:

callbackDate = null
callbackTime = null
callbackReason = null

============================================================
IMPORTANT ENTITY RULE
============================================================

The transcript may contain incorrect speech-to-text results.

Do NOT repair an uncertain word by assuming it is a Tejo EV model.

For example:

"iQOO T Pro"

must NOT automatically become a Tejo EV model.

"Simple One"

must remain a possible competitor unless the conversation
clearly establishes otherwise.

"Ather"

is a competitor reference unless the conversation proves otherwise.

If an entity is uncertain, describe it as an uncertain/possibly
recognized competitor or model rather than inventing a Tejo model.

============================================================
BUSINESS RULE
============================================================

Tejo EV sells electric two-wheelers only.

Do not interpret interest in cars or unrelated products
as Tejo EV purchase interest.

============================================================
CURRENT CONVERSATION
============================================================

${conversationText}

============================================================
FINAL INSTRUCTION
============================================================

Return ONLY valid JSON.

Do not add markdown.

Do not add explanations.
`;

  try {
    const response =
      await generateAnalysisContent(
        prompt,
      );

    const text =
      response.text.trim();

    console.log(
      "Call analysis response:",
      text,
    );

    const analysis =
      JSON.parse(
        extractJsonFromResponse(
          text,
        ),
      );

    // Persist provider/model and latency metadata for debugging
    analysis._provider = response.provider;
    analysis._model = response.model;
    analysis._latencyMs = response.totalElapsedMs;

    if (
      typeof analysis.summary !==
      "string"
    ) {
      throw new Error(
        "Invalid analysis: summary is missing.",
      );
    }

    if (
      typeof analysis.followUpRequired !==
      "boolean"
    ) {
      throw new Error(
        "Invalid analysis: followUpRequired must be boolean.",
      );
    }

    if (
      analysis.callbackDate !==
        null &&
      (
        typeof analysis.callbackDate !==
          "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(
          analysis.callbackDate,
        )
      )
    ) {
      throw new Error(
        "Invalid analysis: callbackDate format.",
      );
    }

    if (
      analysis.callbackTime !==
        null &&
      (
        typeof analysis.callbackTime !==
          "string" ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(
          analysis.callbackTime,
        )
      )
    ) {
      throw new Error(
        "Invalid analysis: callbackTime format.",
      );
    }

    analysis.customerName =
      cleanAnalysisCustomerName(
        analysis.customerName,
      );

    // Normalize interestStatus: handle case variations and alternative phrasings
    const rawInterestStatus =
      typeof analysis.interestStatus === "string"
        ? analysis.interestStatus.trim()
        : null;

    if (rawInterestStatus) {
      const interestLower = rawInterestStatus.toLowerCase();
      if (
        interestLower === "interested" ||
        interestLower === "warm" ||
        interestLower === "high"
      ) {
        analysis.interestStatus = "interested";
      } else if (
        interestLower === "not interested" ||
        interestLower === "not-interested" ||
        interestLower === "opt-out" ||
        interestLower === "do not call"
      ) {
        analysis.interestStatus = "not_interested";
      } else if (
        interestLower === "uncertain" ||
        interestLower === "maybe" ||
        interestLower === "low"
      ) {
        analysis.interestStatus = "uncertain";
      }
    }

    // Normalize callOutcome: handle case variations and alternative phrasings
    const rawCallOutcome =
      typeof analysis.callOutcome === "string"
        ? analysis.callOutcome.trim()
        : null;

    if (rawCallOutcome) {
      const outcomeLower = rawCallOutcome.toLowerCase();
      if (
        outcomeLower === "callback requested" ||
        outcomeLower === "callback-requested" ||
        outcomeLower === "callback scheduled" ||
        outcomeLower.includes("call back") ||
        outcomeLower.includes("callback") ||
        outcomeLower.includes("call me")
      ) {
        analysis.callOutcome = "callback_requested";
      } else if (
        outcomeLower === "not interested" ||
        outcomeLower === "not-interested" ||
        outcomeLower === "opt-out / do not call" ||
        outcomeLower === "opt-out" ||
        outcomeLower === "do not call" ||
        outcomeLower === "not interested right now"
      ) {
        analysis.callOutcome = "not_interested";
      } else       if (
        outcomeLower === "demo visit confirmed" ||
        outcomeLower === "demo-visit-confirmed" ||
        outcomeLower === "showroom visit planned" ||
        outcomeLower === "showroom visit scheduled" ||
        outcomeLower === "test ride booked"
      ) {
        analysis.callOutcome = "demo_visit_confirmed";
      } else if (
        outcomeLower === "normal" ||
        outcomeLower === "completed"
      ) {
        analysis.callOutcome = "normal";
      } else if (
        outcomeLower === "no response" ||
        outcomeLower === "no-response"
      ) {
        analysis.callOutcome = "no_response";
      }
    }

    if (
      !VALID_INTEREST_STATUSES.includes(
        analysis.interestStatus,
      )
    ) {
      analysis.interestStatus =
        "uncertain";
    }

    if (
      !VALID_OUTCOMES.includes(
        analysis.callOutcome,
      )
    ) {
      analysis.callOutcome =
        "normal";
    }

    if (
      !VALID_LANGUAGES.includes(
        analysis.language,
      )
    ) {
      analysis.language =
        analysis.language
          ? String(
              analysis.language,
            ).trim()
          : null;
    }

    // Explicit outcome normalization.
    if (
      analysis.callOutcome ===
      "not_interested"
    ) {
      analysis.interestStatus =
        "not_interested";

      analysis.followUpRequired =
        false;

      analysis.callbackDate =
        null;

      analysis.callbackTime =
        null;

      analysis.callbackReason =
        null;
    }

    if (
      analysis.callOutcome ===
      "callback_requested"
    ) {
      analysis.followUpRequired =
        true;

      if (
        !analysis.callbackReason
      ) {
        analysis.callbackReason =
          "Customer requested a callback.";
      }
    }

    if (
      analysis.callOutcome ===
      "demo_visit_confirmed"
    ) {
      analysis.followUpRequired =
        false;

      analysis.callbackDate =
        null;

      analysis.callbackTime =
        null;

      analysis.callbackReason =
        null;
    }

    if (
      analysis.callOutcome ===
      "no_response"
    ) {
      analysis.followUpRequired =
        false;

      analysis.callbackDate =
        null;

      analysis.callbackTime =
        null;

      analysis.callbackReason =
        null;
    }

    if (
      !analysis.followUpRequired
    ) {
      analysis.callbackDate =
        null;

      analysis.callbackTime =
        null;

      analysis.callbackReason =
        null;
    }

    // ================================================================
    // DETERMINISTIC CALLBACK INTENT VALIDATION
    // ================================================================
    // If the transcript contains clear callback-indicating phrases but the
    // model missed them, override to callback_requested. Never infer callback
    // intent from agent speech - only customer speech counts.
    // ================================================================
    const callbackIndicators = [
      // English
      "call me",
      "call back",
      "callback",
      "call me back",
      "contact me",
      "contact you",
      "call me later",
      "call me tomorrow",
      "call me after",
      "reach out",
      "get in touch",
      "speak with your representative",
      "speak to your executive",
      // Kannada
      "callback maadthiri",
      "nimmann numberge kiri",
      "nanna numberge kiri",
      "nimma numberge kiri",
      "nimma sales executivege helu",
      "shukravara kiri",
      "nale kiri",
      "tomorrow call",
    ];

    const customerSpeech = conversation
      .filter((message) => message.type === "user")
      .map((message) => message.text)
      .join(" ")
      .toLowerCase();

    const hasCustomerCallbackIntent =
      callbackIndicators.some((indicator) =>
        customerSpeech.includes(indicator),
      );

    // If customer clearly asked for callback but model missed it:
    if (
      hasCustomerCallbackIntent &&
      analysis.callOutcome !== "callback_requested"
    ) {
      analysis.callOutcome = "callback_requested";
      analysis.followUpRequired = true;
      if (!analysis.callbackReason) {
        analysis.callbackReason = "Customer requested a callback.";
      }
    }

    // If model said callback_requested but the customer explicitly
    // rejected (interestStatus = not_interested), override to normal.
    // Rejection must never become callback_requested.
    if (
      analysis.callOutcome === "callback_requested" &&
      analysis.interestStatus === "not_interested"
    ) {
      analysis.callOutcome = "normal";
      analysis.followUpRequired = false;
      analysis.callbackDate = null;
      analysis.callbackTime = null;
      analysis.callbackReason = null;
      analysis.nextAction = null;
    }

    // If model said callback_requested but no customer speech indicates
    // callback intent, override to normal. Agent offers to call do not count.
    if (
      analysis.callOutcome === "callback_requested" &&
      !hasCustomerCallbackIntent
    ) {
      analysis.callOutcome = "normal";
      analysis.followUpRequired = false;
      analysis.callbackDate = null;
      analysis.callbackTime = null;
      analysis.callbackReason = null;
      analysis.nextAction = null;
    }

    // Calculate per-call interestScore based on interestStatus and callOutcome.
    // NOTE: no_response must never reduce the interest score; it leaves the
    // per-call score at the base level derived from interestStatus. The
    // customer's persisted interestScore is blended cumulatively in
    // customerService.updateCustomerAfterCall.
    let interestScore = null;
    if (analysis.interestStatus === "interested") {
      interestScore = 70; // Base score for interested
    } else if (analysis.interestStatus === "not_interested") {
      interestScore = 0;
    } else if (analysis.interestStatus === "uncertain") {
      interestScore = 30; // Base score for uncertain
    }

    // Adjust based on callOutcome. no_response intentionally does NOT reduce
    // the score here (see cumulative blend in customerService).
    if (analysis.callOutcome === "callback_requested") {
      interestScore = Math.min(100, (interestScore || 50) + 15);
    } else if (analysis.callOutcome === "demo_visit_confirmed") {
      interestScore = Math.min(100, (interestScore || 50) + 20);
    } else if (analysis.callOutcome === "not_interested") {
      interestScore = 0;
    }
    // no_response: leave interestScore at the base level derived from
    // interestStatus; never reduce.

    analysis.interestScore = interestScore;

    return analysis;
  } catch (error) {
    console.error(
      "Call analysis failed:",
      error,
    );

    throw error;
  }
}

// ============================================================
// CUSTOMER PROFILE (Deterministic Node.js Merge - No External API)
// ============================================================
// Merges previous customer memory with current call analysis
// without making an additional model request.
// Canonical stored format:
//
// PREVIOUS CUSTOMER CONTEXT:
// [all historical calls, clean and unwrapped]
//
// LATEST CALL:
// [current call only]
// ============================================================

// Extracts clean historical content from a summary that may contain
// nested PREVIOUS CUSTOMER CONTEXT: wrappers and LATEST CALL: sections.
// Returns only the historical calls as clean text, or null if none.
function extractHistoricalContent(summary) {
  if (!summary || typeof summary !== "string") return null;

  const trimmed = summary.trim();
  if (!trimmed) return null;

  // Strategy: Find the LAST PREVIOUS CUSTOMER CONTEXT: and extract
  // everything after it. Then remove ALL LATEST CALL: markers and their
  // section headers, keeping only the actual call content as clean history.
  const lastPrevIdx = trimmed.lastIndexOf("PREVIOUS CUSTOMER CONTEXT:");
  if (lastPrevIdx >= 0) {
    let afterPrev = trimmed.slice(lastPrevIdx + "PREVIOUS CUSTOMER CONTEXT:".length);

    // Remove all LATEST CALL: section markers, keeping only the content
    // Split by LATEST CALL: delimiter and rejoin with just newlines
    const parts = afterPrev.split("\n\nLATEST CALL:");
    if (parts.length > 1) {
      // First part is content before any LATEST CALL: (may be empty or have content)
      // Subsequent parts are the content of each LATEST CALL section
      // Join all parts with double newlines to create clean historical text
      afterPrev = parts.join("\n\n");
    }

    return afterPrev.trim();
  }

  // No wrapper format — treat entire summary as historical content
  return trimmed;
}

async function buildCustomerConversationProfile({
  previousSummary = null,
  previousConversationRate = null,
  currentSummary = null,
  currentInterestStatus =
    "uncertain",
}) {
  // Extract clean historical content from previous summary
  // (strips any existing wrappers and LATEST CALL sections)
  const cleanHistory = extractHistoricalContent(previousSummary);

  // Build canonical format: exactly one PREVIOUS + exactly one LATEST
  let mergedSummary;
  if (cleanHistory && currentSummary) {
    mergedSummary = `PREVIOUS CUSTOMER CONTEXT:\n${cleanHistory}\n\nLATEST CALL:\n${currentSummary}`;
  } else if (cleanHistory) {
    mergedSummary = `PREVIOUS CUSTOMER CONTEXT:\n${cleanHistory}`;
  } else {
    mergedSummary = currentSummary;
  }

  // Deterministic conversation rate
  let conversationRate =
    typeof previousConversationRate === "number"
      ? previousConversationRate
      : 50;

  // Adjust rate based on current call interest
  if (currentInterestStatus === "not_interested") {
    conversationRate = 0;
  } else if (currentInterestStatus === "interested") {
    conversationRate = Math.min(100, conversationRate + 10);
  }

  return {
    summary: mergedSummary,
    conversationRate: Math.round(conversationRate),
  };
}
module.exports = {
  analyzeCall,
  buildCustomerConversationProfile,
};