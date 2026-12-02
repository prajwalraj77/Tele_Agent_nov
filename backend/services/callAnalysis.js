// ============================================================
// CALL ANALYSIS
// ============================================================
// Analyzes completed calls and maintains customer history.
// Post-call analysis: NVIDIA (primary) -> Gemini (fallback chain)
// Customer memory merge: deterministic Node.js (no external API)
// ============================================================

const {
  GoogleGenAI,
} = require("@google/genai");

const axios = require("axios");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// NVIDIA Configuration (Primary)
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_ANALYSIS_MODEL =
  process.env.NVIDIA_ANALYSIS_MODEL ||
  "nemotron-3.5-super-vl-120b-a12b";
const NVIDIA_ANALYSIS_TIMEOUT_MS =
  parseInt(process.env.NVIDIA_ANALYSIS_TIMEOUT_MS, 10) || 30000;

// Gemini Configuration (Fallback)
const PRIMARY_ANALYSIS_MODEL =
  process.env.GEMINI_ANALYSIS_MODEL ||
  "gemini-3.8-flash";

const FALLBACK_MODELS = (
  process.env.GEMINI_ANALYSIS_FALLBACK_MODELS ||
  "gemini-3.6-flash,gemini-3.5-flash-lite"
)
  .split(",")
  .map((model) => model.trim())
  .filter(Boolean);

// Fallback chain: NVIDIA first, then Gemini models
const ANALYSIS_FALLBACK_CHAIN = [
  { provider: "nvidia", model: NVIDIA_ANALYSIS_MODEL },
  { provider: "gemini", model: PRIMARY_ANALYSIS_MODEL },
  ...FALLBACK_MODELS.map((model) => ({ provider: "gemini", model })),
].filter((entry) => entry.model);

const ANALYSIS_TIMEOUT_MS = 30000;

// Customer Profile is now deterministic Node.js merge (no external API call)
// Kept for compatibility with existing exports

const VALID_OUTCOMES = [
  "normal",
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "no_response",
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
  maxRetries = 2,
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
}) {
  if (!NVIDIA_API_KEY) {
    throw new Error("NVIDIA_API_KEY not configured");
  }

  try {
    console.log(
      `NVIDIA ${operationName} request: model=${model}`,
    );

    const response = await axios.post(
      "https://integrate.api.nvidia.com/v1/chat/completions",
      {
        model,
        messages: [{ role: "user", content: contents }],
        temperature: 0.1,
        max_tokens: 2048,
        top_p: 0.95,
      },
      {
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${NVIDIA_API_KEY}`,
          "Content-Type": "application/json",
        },
      },
    );

    const text = response.data.choices?.[0]?.message?.content;
    if (!text) {
      throw new Error("Empty NVIDIA response");
    }

    // Return in same format as Gemini response for compatibility
    return { text };
  } catch (error) {
    const message = error?.message || "";
    const status = error?.response?.status;

    // Don't retry on auth failures
    if (status === 401 || status === 403) {
      console.error(
        `NVIDIA ${operationName} authentication failed (status=${status}). Will fall back to Gemini.`,
      );
      throw error;
    }

    const retryable =
      status === 429 ||
      status === 500 ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      message
        .toLowerCase()
        .includes("timed out") ||
      error?.code === "ECONNABORTED" ||
      message
        .toLowerCase()
        .includes("timeout");

    console.error(
      `NVIDIA ${operationName} failed: model=${model}, status=${status}, retryable=${retryable}`,
    );

    if (error?.response?.data) {
      console.error(
        JSON.stringify(error.response.data),
      );
    } else {
      console.error(message);
    }

    if (!retryable) {
      throw error;
    }

    // Single retry for NVIDIA
    const delay = 2000;
    console.warn(
      `Retrying NVIDIA ${operationName} in ${delay}ms...`,
    );

    await new Promise((resolve) =>
      setTimeout(resolve, delay),
    );

    try {
      const response = await axios.post(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        {
          model,
          messages: [{ role: "user", content: contents }],
          temperature: 0.1,
          max_tokens: 2048,
          top_p: 0.95,
        },
        {
          timeout: timeoutMs,
          headers: {
            Authorization: `Bearer ${NVIDIA_API_KEY}`,
            "Content-Type": "application/json",
          },
        },
      );

      const text = response.data.choices?.[0]?.message?.content;
      if (!text) {
        throw new Error("Empty NVIDIA response on retry");
      }

      return { text };
    } catch (retryError) {
      console.error(
        `NVIDIA ${operationName} retry failed:`,
        retryError?.message || retryError,
      );
      throw retryError;
    }
  }
}

// ============================================================
// ANALYSIS FALLBACK CHAIN: NVIDIA -> Gemini chain
// ============================================================

async function generateAnalysisContent(
  contents,
) {
  let lastError = null;

  for (let index = 0; index < ANALYSIS_FALLBACK_CHAIN.length; index++) {
    const entry = ANALYSIS_FALLBACK_CHAIN[index];
    const { provider, model } = entry;

    try {
      if (provider === "nvidia") {
        return await generateNVIDIAContent({
          model,
          contents,
          operationName: "analysis",
          timeoutMs: NVIDIA_ANALYSIS_TIMEOUT_MS,
        });
      } else {
        return await generateGeminiContent({
          model,
          contents,
          operationName: "analysis",
          timeoutMs: ANALYSIS_TIMEOUT_MS,
          maxRetries: 2,
        });
      }
    } catch (error) {
      lastError = error;

      if (index < ANALYSIS_FALLBACK_CHAIN.length - 1) {
        const nextModel = ANALYSIS_FALLBACK_CHAIN[index + 1].model;
        console.warn(
          `${provider.toUpperCase()} analysis model ${model} unavailable. Trying fallback model ${nextModel}.`,
        );
      }
    }
  }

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
especially an explicit callback request.

Normal product exploration does not automatically mean
followUpRequired = true.

If the customer explicitly asks for a callback,
followUpRequired MUST be true.

============================================================
NEXT ACTION
============================================================

Set nextAction ONLY when followUpRequired = true.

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