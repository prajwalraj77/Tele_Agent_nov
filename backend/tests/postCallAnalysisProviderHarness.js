// ====================================================================
// POST-CALL ANALYSIS PROVIDER TEST HARNESS
// ====================================================================
// Tests NVIDIA and Gemini providers with real API calls.
// Phase 1: Each provider/model tested once per transcript (fast fail for NVIDIA)
// Phase 2: Fallback chain tested 6 rounds per transcript = 36 attempts
// Total: 36 individual + 36 chain = 72 attempts
// ====================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "..", ".env") });

const axios = require("axios");
const {
  GoogleGenAI,
} = require("@google/genai");

// ====================================================================
// CONFIGURATION (from .env - never print secrets)
// ====================================================================

const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
const NVIDIA_TIMEOUT_MS = parseInt(process.env.NVIDIA_ANALYSIS_TIMEOUT_MS, 10) || 12000;
const NVIDIA_MAX_RETRIES = parseInt(process.env.NVIDIA_MAX_RETRIES, 10) || 1;

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_TIMEOUT_MS = 15000;

const geminiClient = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// ====================================================================
// PROVIDER MODELS TO TEST
// ====================================================================

const NVIDIA_MODELS = [
  "nvidia/nemotron-3-super-120b-a12b", // deprecated (should fail 410)
  "nemotron-3.5-lightning-30b-a3b",     // potential replacement
  "nemotron-3.5-super-vl-120b-a12b",     // potential replacement
];

const GEMINI_MODELS = [
  "gemini-3.8-flash",    // primary
  "gemini-3.6-flash",    // fallback 1
  "gemini-3.5-flash-lite", // fallback 2
];

// ====================================================================
// SYNTHETIC TRANSCRIPTS (6 scenarios)
// ====================================================================

const TRANSCRIPTS = [
  {
    id: "T1",
    name: "Kannada customer interested in scooter",
    language: "Kannada",
    conversation: [
      { type: "user", text: "Namaskara, Tejo EV range eshtu?" },
      { type: "assistant", text: "Tejo EV range is 120 kilometers on a single charge." },
      { type: "user", text: "Price eshtu? Test ride madabahude?" },
      { type: "assistant", text: "Price starts at 95,000 rupees. Yes, test rides are available at our showroom." },
      { type: "user", text: "Nanna nimma nanna numberge shukravara kale kiri. Callback maadthiri." },
    ],
    expected: {
      interestStatus: "interested",
      callOutcome: "callback_requested",
      followUpRequired: true,
      language: "Kannada-English",
    },
  },
  {
    id: "T2",
    name: "Kannada customer rejecting all models",
    language: "Kannada",
    conversation: [
      { type: "assistant", text: "Hello, this is Tejo EV calling about our electric scooters." },
      { type: "user", text: "I am not interested. Please don't call me again." },
      { type: "assistant", text: "Understood. I will remove your number from our contact list." },
    ],
    expected: {
      interestStatus: "not_interested",
      callOutcome: "not_interested",
      followUpRequired: false,
      language: "English",
    },
  },
  {
    id: "T3",
    name: "Kannada customer explicitly requesting callback",
    language: "Kannada",
    conversation: [
      { type: "user", text: "Namaskara, Tejo EV price eshtu?" },
      { type: "assistant", text: "Price starts at 95,000 rupees." },
      { type: "user", text: "Tomorrow call me back with discount details." },
      { type: "assistant", text: "Understood. I will schedule a callback for tomorrow." },
    ],
    expected: {
      interestStatus: "interested",
      callOutcome: "callback_requested",
      followUpRequired: true,
      language: "Kannada-English",
    },
  },
  {
    id: "T4",
    name: "Hindi customer interested in scooter",
    language: "Hindi",
    conversation: [
      { type: "user", text: "Namaste, Tejo EV ki range kya hai?" },
      { type: "assistant", text: "Tejo EV ki range 120 kilometer hai single charge pe." },
      { type: "user", text: "Aur price kya hai? Test ride available hai?" },
      { type: "assistant", text: "Price 95,000 rupees se start hai. Haan, test ride available hai hamare showroom pe." },
      { type: "user", text: "Main kal call karunga discount ke liye." },
    ],
    expected: {
      interestStatus: "interested",
      callOutcome: "callback_requested",
      followUpRequired: true,
      language: "Hindi-English",
    },
  },
  {
    id: "T5",
    name: "Mixed Kannada-English conversation",
    language: "Kannada-English",
    conversation: [
      { type: "user", text: "Hello, I want to know about Tejo EV E4 Pro." },
      { type: "assistant", text: "E4 Pro has 450 km range and 8.5 kWh battery." },
      { type: "user", text: "Range eshtu? Price eshtu?" },
      { type: "assistant", text: "Range is 450 km. Price starts at 2,59,999 rupees." },
      { type: "user", text: "Ok, I'll visit showroom tomorrow." },
    ],
    expected: {
      interestStatus: "interested",
      callOutcome: "normal",
      followUpRequired: false,
      language: "Kannada-English",
    },
  },
  {
    id: "T6",
    name: "Kannada conversation with ambiguous responses",
    language: "Kannada",
    conversation: [
      { type: "user", text: "Hello?" },
      { type: "assistant", text: "Hello, this is Tejo EV. How can I help you?" },
      { type: "user", text: "Hmm..." },
      { type: "assistant", text: "Are you interested in electric scooters?" },
      { type: "user", text: "Maybe later." },
    ],
    expected: {
      interestStatus: "uncertain",
      callOutcome: "normal",
      followUpRequired: false,
      language: "Kannada-English",
    },
  },
];

// ====================================================================
// ANALYSIS SCHEMA VALIDATION
// ====================================================================

const REQUIRED_FIELDS = [
  "customerName",
  "summary",
  "language",
  "interestStatus",
  "callOutcome",
  "followUpRequired",
  "callbackDate",
  "callbackTime",
  "callbackReason",
  "nextAction",
];

const VALID_INTEREST_STATUSES = ["interested", "not_interested", "uncertain"];
const VALID_OUTCOMES = [
  "normal",
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "no_response",
];
const VALID_LANGUAGES = [
  "Kannada", "English", "Hindi", "Tamil", "Telugu", "Malayalam",
  "Marathi", "Bengali", "Gujarati", "Punjabi", "Odia", "Assamese",
  "Konkani", "Urdu", "Kannada-English", "Hindi-English", "Tamil-English",
  "Telugu-English", "Malayalam-English", "Marathi-English",
  "Bengali-English", "Kannada-Hindi-English", "Other",
];

function validateAnalysis(analysis, transcript) {
  const errors = [];
  const warnings = [];

  for (const field of REQUIRED_FIELDS) {
    if (!(field in analysis)) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if (typeof analysis.summary !== "string") {
    errors.push("summary is not a string");
  }
  if (typeof analysis.followUpRequired !== "boolean") {
    errors.push("followUpRequired is not boolean");
  }
  if (analysis.callbackDate !== null && typeof analysis.callbackDate !== "string") {
    errors.push("callbackDate is not null or string");
  }
  if (analysis.callbackTime !== null && typeof analysis.callbackTime !== "string") {
    errors.push("callbackTime is not null or string");
  }

  if (VALID_INTEREST_STATUSES.indexOf(analysis.interestStatus) === -1) {
    errors.push(`Invalid interestStatus: ${analysis.interestStatus}`);
  }
  if (VALID_OUTCOMES.indexOf(analysis.callOutcome) === -1) {
    errors.push(`Invalid callOutcome: ${analysis.callOutcome}`);
  }
  if (analysis.language && VALID_LANGUAGES.indexOf(analysis.language) === -1) {
    warnings.push(`Language not in valid list: ${analysis.language}`);
  }

  if (analysis.callOutcome === "not_interested" && analysis.interestStatus !== "not_interested") {
    warnings.push("callOutcome=not_interested but interestStatus!=not_interested");
  }
  if (analysis.callOutcome === "callback_requested" && !analysis.followUpRequired) {
    errors.push("callOutcome=callback_requested but followUpRequired=false");
  }
  if (analysis.followUpRequired && analysis.nextAction === null) {
    warnings.push("followUpRequired=true but nextAction=null");
  }
  if (!analysis.followUpRequired && analysis.callbackDate !== null) {
    warnings.push("followUpRequired=false but callbackDate set");
  }

  if (analysis.interestStatus !== transcript.expected.interestStatus) {
    errors.push(
      `Interest mismatch: expected ${transcript.expected.interestStatus}, got ${analysis.interestStatus}`
    );
  }
  if (analysis.callOutcome !== transcript.expected.callOutcome) {
    errors.push(
      `Outcome mismatch: expected ${transcript.expected.callOutcome}, got ${analysis.callOutcome}`
    );
  }
  if (analysis.followUpRequired !== transcript.expected.followUpRequired) {
    errors.push(
      `Follow-up mismatch: expected ${transcript.expected.followUpRequired}, got ${analysis.followUpRequired}`
    );
  }

  if (!transcript.expected.followUpRequired && analysis.followUpRequired) {
    errors.push("Callback invented when customer did not request one");
  }

  if (transcript.expected.interestStatus === "not_interested" && analysis.callOutcome === "callback_requested") {
    errors.push("Rejection incorrectly classified as callback_requested");
  }

  return { errors, warnings, isValid: errors.length === 0 };
}

// ====================================================================
// NVIDIA REQUEST
// ====================================================================

async function callNVIDIA(model, contents, attemptNum) {
  if (!NVIDIA_API_KEY) {
    return {
      provider: "nvidia",
      model,
      success: false,
      error: "NVIDIA_API_KEY not configured",
      errorCode: "MISSING_API_KEY",
      latencyMs: 0,
      httpStatus: null,
      validJson: false,
      analysis: null,
      attempt: attemptNum,
    };
  }

  const axiosInstance = axios.create({
    baseURL: NVIDIA_BASE_URL,
    timeout: NVIDIA_TIMEOUT_MS,
  });

  const startTime = Date.now();
  try {
    const response = await axiosInstance.post(
      "/chat/completions",
      {
        model,
        messages: [{ role: "user", content: contents }],
        temperature: 0.1,
        max_tokens: 2048,
        top_p: 0.95,
      },
      {
        headers: {
          Authorization: `Bearer ${NVIDIA_API_KEY}`,
          "Content-Type": "application/json",
        },
      }
    );

    const latencyMs = Date.now() - startTime;
    const text = response.data.choices?.[0]?.message?.content;

    let analysis = null;
    let validJson = false;
    let parseError = null;

    if (text) {
      try {
        const cleaned = text.trim().replace(/```(?:json)?\s*([\s\S]*?)\s*```/g, "$1").trim();
        analysis = JSON.parse(cleaned);
        validJson = true;
      } catch (e) {
        parseError = e.message;
      }
    }

    return {
      provider: "nvidia",
      model,
      success: true,
      error: null,
      errorCode: null,
      latencyMs,
      httpStatus: response.status,
      validJson,
      parseError,
      analysis,
      attempt: attemptNum,
    };
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    const status = error?.response?.status;
    const code = error?.code;
    const message = error?.message || "";

    let errorCode = null;
    if (status === 401 || status === 403) errorCode = "AUTH_FAILURE";
    else if (status === 404 || status === 410) errorCode = "MODEL_UNAVAILABLE";
    else if (status === 429) errorCode = "RATE_LIMIT";
    else if (status >= 500) errorCode = "SERVER_ERROR";
    else if (code === "ECONNABORTED" || message.includes("timeout")) errorCode = "TIMEOUT";
    else errorCode = "UNKNOWN";

    return {
      provider: "nvidia",
      model,
      success: false,
      error: message,
      errorCode,
      latencyMs,
      httpStatus: status,
      validJson: false,
      analysis: null,
      attempt: attemptNum,
    };
  }
}

// ====================================================================
// GEMINI REQUEST
// ====================================================================

async function callGemini(model, contents, attemptNum) {
  if (!GEMINI_API_KEY) {
    return {
      provider: "gemini",
      model,
      success: false,
      error: "GEMINI_API_KEY not configured",
      errorCode: "MISSING_API_KEY",
      latencyMs: 0,
      httpStatus: null,
      validJson: false,
      analysis: null,
      attempt: attemptNum,
    };
  }

  const startTime = Date.now();
  try {
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error("timeout")), GEMINI_TIMEOUT_MS);
    });

    const response = await Promise.race([
      geminiClient.models.generateContent({ model, contents }),
      timeoutPromise,
    ]);

    const latencyMs = Date.now() - startTime;
    const text = response.text || "";

    let analysis = null;
    let validJson = false;
    let parseError = null;

    if (text) {
      try {
        const cleaned = text.trim().replace(/```(?:json)?\s*([\s\S]*?)\s*```/g, "$1").trim();
        analysis = JSON.parse(cleaned);
        validJson = true;
      } catch (e) {
        parseError = e.message;
      }
    }

    return {
      provider: "gemini",
      model,
      success: true,
      error: null,
      errorCode: null,
      latencyMs,
      httpStatus: 200,
      validJson,
      parseError,
      analysis,
      attempt: attemptNum,
    };
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    const message = error?.message || "";
    const status = error?.response?.status;
    const code = error?.code;

    let errorCode = null;
    if (status === 401 || status === 403) errorCode = "AUTH_FAILURE";
    else if (status === 404 || status === 410) errorCode = "MODEL_UNAVAILABLE";
    else if (status === 429) errorCode = "RATE_LIMIT";
    else if (status >= 500) errorCode = "SERVER_ERROR";
    else if (code === "ECONNABORTED" || message.includes("timeout")) errorCode = "TIMEOUT";
    else errorCode = "UNKNOWN";

    return {
      provider: "gemini",
      model,
      success: false,
      error: message,
      errorCode,
      latencyMs,
      httpStatus: status,
      validJson: false,
      analysis: null,
      attempt: attemptNum,
    };
  }
}

// ====================================================================
// FALLBACK CHAIN TEST
// ====================================================================

async function testFallbackChain(transcript, roundNum) {
  const chain = [
    { provider: "nvidia", model: "nvidia/nemotron-3-super-120b-a12b" },
    { provider: "gemini", model: "gemini-3.8-flash" },
    { provider: "gemini", model: "gemini-3.6-flash" },
    { provider: "gemini", model: "gemini-3.5-flash-lite" },
  ];

  const results = [];
  const conversationText = transcript.conversation
    .map(m => `${m.type === "user" ? "Customer" : "AI Sales Assistant"}: ${m.text}`)
    .join("\n");

  const prompt = `You are a STRICT call analysis system for Tejo EV. Analyze ONLY the CURRENT phone conversation. Return ONLY valid JSON with fields: customerName, summary, language, interestStatus, callOutcome, followUpRequired, callbackDate, callbackTime, callbackReason, nextAction.

CONVERSATION:
${conversationText}`;

  for (const entry of chain) {
    let result;
    if (entry.provider === "nvidia") {
      result = await callNVIDIA(entry.model, prompt, results.length + 1);
    } else {
      result = await callGemini(entry.model, prompt, results.length + 1);
    }

    results.push({
      ...result,
      handledBy: `${result.provider}/${result.model}`,
      transcriptId: transcript.id,
      round: roundNum,
    });

    if (result.success && result.validJson && result.analysis) {
      const validation = validateAnalysis(result.analysis, transcript);
      result.validation = validation;
      result.handledBy = `${result.provider}/${result.model}`;
      return results; // Success, stop chain
    }
    result.handledBy = `${result.provider}/${result.model}`;
  }

  // All providers failed
  results[results.length - 1].validation = { errors: ["All providers failed"], warnings: [], isValid: false };
  results[results.length - 1].handledBy = `${results[results.length - 1].provider}/${results[results.length - 1].model}`;
  return results;
}

// ====================================================================
// INDIVIDUAL PROVIDER TEST (1 round per model per transcript)
// ====================================================================

async function testProvider(modelConfig, transcript) {
  const { provider, model } = modelConfig;
  const conversationText = transcript.conversation
    .map(m => `${m.type === "user" ? "Customer" : "AI Sales Assistant"}: ${m.text}`)
    .join("\n");

  const prompt = `You are a STRICT call analysis system for Tejo EV. Analyze ONLY the CURRENT phone conversation. Return ONLY valid JSON with fields: customerName, summary, language, interestStatus, callOutcome, followUpRequired, callbackDate, callbackTime, callbackReason, nextAction.

CONVERSATION:
${conversationText}`;

  let result;
  if (provider === "nvidia") {
    result = await callNVIDIA(model, prompt, 1);
  } else {
    result = await callGemini(model, prompt, 1);
  }

  let validation = null;
  if (result.success && result.validJson && result.analysis) {
    validation = validateAnalysis(result.analysis, transcript);
  }

  return {
    provider,
    model,
    transcriptId: transcript.id,
    round: 1,
    ...result,
    validation,
  };
}

// ====================================================================
// MAIN TEST RUNNER
// ====================================================================

async function main() {
  console.log("=".repeat(70));
  console.log("POST-CALL ANALYSIS PROVIDER TEST HARNESS");
  console.log("=".repeat(70));
  console.log(`NVIDIA models: ${NVIDIA_MODELS.join(", ")}`);
  console.log(`Gemini models: ${GEMINI_MODELS.join(", ")}`);
  console.log(`Transcripts: ${TRANSCRIPTS.length}`);
  console.log(`Phase 1: Individual provider tests (1 round each)`);
  console.log(`Phase 2: Fallback chain (6 rounds per transcript = 36 attempts)`);
  console.log("=".repeat(70));
  console.log("");

  const allResults = [];

  // ====================================================================
  // PHASE 1: Individual provider tests (1 round per model per transcript)
  // ====================================================================
  console.log("PHASE 1: Individual provider tests");
  console.log("-".repeat(70));

  for (const transcript of TRANSCRIPTS) {
    for (const model of NVIDIA_MODELS) {
      const result = await testProvider({ provider: "nvidia", model }, transcript);
      allResults.push(result);
      const status = result.success ? (result.validJson ? "VALID_JSON" : "INVALID_JSON") : `FAILED(${result.errorCode || "UNKNOWN"})`;
      console.log(`  NVIDIA/${model} | ${transcript.id} | ${status} | ${result.latencyMs}ms | HTTP ${result.httpStatus}`);
    }

    for (const model of GEMINI_MODELS) {
      const result = await testProvider({ provider: "gemini", model }, transcript);
      allResults.push(result);
      const status = result.success ? (result.validJson ? "VALID_JSON" : "INVALID_JSON") : `FAILED(${result.errorCode || "UNKNOWN"})`;
      console.log(`  Gemini/${model} | ${transcript.id} | ${status} | ${result.latencyMs}ms | HTTP ${result.httpStatus}`);
    }
  }

  // ====================================================================
  // PHASE 2: Test fallback chain (6 rounds per transcript)
  // ====================================================================
  console.log("");
  console.log("PHASE 2: Fallback chain tests (6 rounds per transcript)");
  console.log("-".repeat(70));

  for (const transcript of TRANSCRIPTS) {
    for (let round = 1; round <= 6; round++) {
      const chainResults = await testFallbackChain(transcript, round);
      allResults.push(...chainResults);

      const lastResult = chainResults[chainResults.length - 1];
      const handler = lastResult.handledBy || "none";
      const status = lastResult.success && lastResult.validJson ? "SUCCESS" : "ALL_FAILED";
      console.log(`  Chain | ${transcript.id} | Round ${round} | ${status} | Handled by: ${handler}`);

      // Small delay between chain rounds
      if (round < 6) {
        await new Promise(r => setTimeout(r, 300));
      }
    }
  }

  // ====================================================================
  // SUMMARY
  // ====================================================================
  console.log("");
  console.log("=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));

  const stats = {};
  for (const result of allResults) {
    const key = `${result.provider}/${result.model}`;
    if (!stats[key]) {
      stats[key] = { total: 0, success: 0, validJson: 0, validClassification: 0, latencies: [], errors: {} };
    }
    stats[key].total++;
    if (result.success) stats[key].success++;
    if (result.validJson) stats[key].validJson++;
    if (result.validation && result.validation.isValid) stats[key].validClassification++;
    if (result.latencyMs) stats[key].latencies.push(result.latencyMs);
    if (result.errorCode) {
      stats[key].errors[result.errorCode] = (stats[key].errors[result.errorCode] || 0) + 1;
    }
  }

  for (const [key, s] of Object.entries(stats)) {
    const latencies = s.latencies.sort((a, b) => a - b);
    const avgLat = latencies.length > 0 ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(0) : "N/A";
    const medLat = latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : "N/A";
    const maxLat = latencies.length > 0 ? latencies[latencies.length - 1] : "N/A";

    console.log(`\n${key}:`);
    console.log(`  Total: ${s.total}, Success: ${s.success}, Valid JSON: ${s.validJson}, Valid Classification: ${s.validClassification}`);
    console.log(`  Latency - Avg: ${avgLat}ms, Median: ${medLat}ms, Max: ${maxLat}ms`);
    if (Object.keys(s.errors).length > 0) {
      console.log(`  Errors: ${JSON.stringify(s.errors)}`);
    }
  }

  const chainResults = allResults.filter(r => r.handledBy);
  console.log(`\nFallback chain: ${chainResults.length} attempts`);
  const chainSuccess = chainResults.filter(r => r.success && r.validJson).length;
  console.log(`  Successful: ${chainSuccess}, Failed: ${chainResults.length - chainSuccess}`);

  const classificationErrors = allResults.filter(r => r.validation && !r.validation.isValid);
  console.log(`\nClassification errors: ${classificationErrors.length}`);
  for (const err of classificationErrors) {
    console.log(`  ${err.provider}/${err.model} | ${err.transcriptId} | Round ${err.round}: ${err.validation.errors.join(", ")}`);
  }

  console.log("");
  console.log("=".repeat(70));
  console.log("TEST COMPLETE");
  console.log("=".repeat(70));
}

main().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
