// ====================================================================
// PRODUCTION-PATH POST-CALL ANALYSIS TEST
// ====================================================================
// Tests the actual callAnalysis.js pipeline with real NVIDIA API calls
// and mocked Gemini fallback. 6 transcripts × 5 rounds = 30 attempts.
// ====================================================================

require("dotenv").config({ path: require("path").resolve("backend/.env") });

const Module = require("module");
const path = require("path");

// ====================================================================
// Mock @google/genai to throw quota errors (simulating exhausted Gemini)
// ====================================================================

function buildMockGenAISource() {
  return `
class GoogleGenAI {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.models = {
      generateContent: async () => {
        const err = new Error("You exceeded your current quota");
        err.status = 429;
        err.response = { status: 429, data: { error: { code: 429, message: "Quota exceeded" } } };
        throw err;
      },
    };
  }
}
module.exports = { GoogleGenAI };
`;
}

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(buildMockGenAISource(), genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

// Clear callAnalysis from cache so it reloads with our mock
delete Module._cache[require.resolve("../services/callAnalysis")];

const { analyzeCall } = require("../services/callAnalysis");

const {
  connectSuiteDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");
const Call = require("../models/Call");

// ====================================================================
// 6 SYNTHETIC TRANSCRIPTS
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
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true, language: "Kannada" },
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
    expected: { interestStatus: "not_interested", callOutcome: "not_interested", followUpRequired: false, language: "English" },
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
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true, language: "Kannada-English" },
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
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true, language: "Hindi-English" },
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
      { type: "user", text: "Ok, I will visit showroom tomorrow." },
    ],
    expected: { interestStatus: "interested", callOutcome: "normal", followUpRequired: false, language: "Kannada-English" },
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
    expected: { interestStatus: "uncertain", callOutcome: "normal", followUpRequired: false, language: "Kannada-English" },
  },
];

// ====================================================================
// VALIDATION
// ====================================================================
const REQUIRED_FIELDS = [
  "customerName", "summary", "language", "interestStatus",
  "callOutcome", "followUpRequired", "callbackDate", "callbackTime",
  "callbackReason", "nextAction",
];

function validateAnalysis(analysis, transcript) {
  const errors = [];
  for (const field of REQUIRED_FIELDS) {
    if (!(field in analysis)) errors.push(`Missing: ${field}`);
  }
  if (typeof analysis.summary !== "string") errors.push("summary not string");
  if (typeof analysis.followUpRequired !== "boolean") errors.push("followUpRequired not boolean");
  if (analysis.interestStatus !== transcript.expected.interestStatus) {
    errors.push(`Interest: expected ${transcript.expected.interestStatus}, got ${analysis.interestStatus}`);
  }
  if (analysis.callOutcome !== transcript.expected.callOutcome) {
    errors.push(`Outcome: expected ${transcript.expected.callOutcome}, got ${analysis.callOutcome}`);
  }
  if (analysis.followUpRequired !== transcript.expected.followUpRequired) {
    errors.push(`Follow-up: expected ${transcript.expected.followUpRequired}, got ${analysis.followUpRequired}`);
  }
  return errors;
}

async function main() {
  await connectSuiteDb("provider");

  console.log("=".repeat(70));
  console.log("PRODUCTION-PATH POST-CALL ANALYSIS TEST");
  console.log("Real NVIDIA API calls via callAnalysis.js pipeline");
  console.log("6 transcripts x 5 rounds = 30 attempts");
  console.log("=".repeat(70));
  console.log("");

  const allResults = [];

  for (const transcript of TRANSCRIPTS) {
    for (let round = 1; round <= 5; round++) {
      const startTime = Date.now();
      let result;

      try {
        result = await analyzeCall(transcript.conversation);
        const latencyMs = Date.now() - startTime;

        const validationErrors = validateAnalysis(result, transcript);
        const isValid = validationErrors.length === 0;

        allResults.push({
          transcriptId: transcript.id,
          transcriptName: transcript.name,
          round,
          provider: result._provider,
          model: result._model,
          latencyMs: result._latencyMs || latencyMs,
          validJson: true,
          validationErrors,
          isValid,
          interestStatus: result.interestStatus,
          callOutcome: result.callOutcome,
          followUpRequired: result.followUpRequired,
        });

        const status = isValid ? "SUCCESS" : "FAILED";
        console.log(
          `  ${transcript.id} | Round ${round} | ${status} | Provider: ${result._provider}/${result._model} | ${latencyMs}ms | ${validationErrors.length} errors`
        );
      } catch (error) {
        const latencyMs = Date.now() - startTime;
        allResults.push({
          transcriptId: transcript.id,
          transcriptName: transcript.name,
          round,
          provider: "unknown",
          model: "unknown",
          latencyMs,
          validJson: false,
          validationErrors: [error.message],
          isValid: false,
          interestStatus: null,
          callOutcome: null,
          followUpRequired: null,
        });

        console.log(
          `  ${transcript.id} | Round ${round} | FAILED | Error: ${error.message} | ${latencyMs}ms`
        );
      }

      // Delay between requests
      await new Promise(r => setTimeout(r, 500));
    }
  }

  // Summary
  console.log("");
  console.log("=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));

  const total = allResults.length;
  const successful = allResults.filter(r => r.isValid).length;
  const failed = total - successful;
  const validJsonCount = allResults.filter(r => r.validJson).length;
  const latencies = allResults.map(r => r.latencyMs).sort((a, b) => a - b);
  const avgLatency = latencies.reduce((a, b) => a + b, 0) / total;
  const medLatency = latencies[Math.floor(latencies.length / 2)];
  const maxLatency = latencies[latencies.length - 1];
  const minLatency = latencies[0];

  // Provider breakdown
  const nvidiaResults = allResults.filter(r => r.provider === "nvidia");
  const geminiResults = allResults.filter(r => r.provider === "gemini");

  console.log(`Total attempts: ${total}`);
  console.log(`Successful: ${successful}`);
  console.log(`Failed: ${failed}`);
  console.log(`Valid JSON: ${validJsonCount}`);
  console.log(`Latency - Avg: ${avgLatency.toFixed(0)}ms, Median: ${medLatency}ms, Max: ${maxLatency}ms, Min: ${minLatency}ms`);
  console.log(`NVIDIA attempts: ${nvidiaResults.length}, Successful: ${nvidiaResults.filter(r => r.isValid).length}`);
  console.log(`Gemini attempts: ${geminiResults.length}, Successful: ${geminiResults.filter(r => r.isValid).length}`);
  console.log("");

  // Per-transcript breakdown
  for (const transcript of TRANSCRIPTS) {
    const tResults = allResults.filter(r => r.transcriptId === transcript.id);
    const tSuccess = tResults.filter(r => r.isValid).length;
    console.log(`  ${transcript.id} (${transcript.name}): ${tSuccess}/${tResults.length} successful`);
  }

  // Kannada-only check (T1, T2, T3, T6)
  console.log("");
  console.log("Kannada-only language check:");
  for (const t of [T1 = TRANSCRIPTS[0], TRANSCRIPTS[1], TRANSCRIPTS[2], TRANSCRIPTS[5]]) {
    const tResults = allResults.filter(r => r.transcriptId === t.id);
    const langs = [...new Set(tResults.map(r => r.language))];
    console.log(`  ${t.id} (${t.name}): languages observed = ${langs.join(", ")}`);
  }

  await disconnectTestDb();

  console.log("");
  console.log("PRODUCTION-PATH TEST COMPLETE");
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
