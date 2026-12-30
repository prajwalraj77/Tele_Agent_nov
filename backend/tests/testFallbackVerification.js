// ====================================================================
// FALLBACK VERIFICATION TEST
// ====================================================================
// Tests NVIDIA → Gemini fallback with mocked provider failures.
// Tests: 429, 500, timeout, invalid response, circuit breaker.
// ====================================================================

require("dotenv").config({ path: require("path").resolve("backend/.env") });

const Module = require("module");
const path = require("path");

// ====================================================================
// Mock axios for NVIDIA (mocked BEFORE callAnalysis is required)
// ====================================================================

let nvidiaMockMode = "success";

function buildMockAxiosSource() {
  return `
class Axios {
  static create(config) {
    return {
      post: async (url, data, requestConfig) => {
        const mode = global.__nvidiaMockMode || "success";
        if (mode === "429") {
          const err = new Error("Rate limited");
          err.status = 429;
          err.response = { status: 429, data: { error: { code: 429, message: "Rate limited" } } };
          throw err;
        }
        if (mode === "500") {
          const err = new Error("Server error");
          err.status = 500;
          err.response = { status: 500, data: { error: { code: 500, message: "Server error" } } };
          throw err;
        }
        if (mode === "timeout") {
          const err = new Error("Request timed out after 12000ms");
          err.code = "ECONNABORTED";
          throw err;
        }
        if (mode === "invalid") {
          return {
            data: { choices: [{ message: { content: 'Not valid JSON at all' } }] },
            status: 200,
          };
        }
        if (mode === "circuit_breaker") {
          return {
            data: { choices: [{ message: { content: '{"test": true}' } }] },
            status: 200,
          };
        }
        // success mode
        return {
          data: { choices: [{ message: { content: JSON.stringify({
            customerName: "NVIDIA Customer",
            summary: "NVIDIA analysis",
            language: "English",
            interestStatus: "interested",
            callOutcome: "normal",
            followUpRequired: false,
            callbackDate: null,
            callbackTime: null,
            callbackReason: null,
            nextAction: null,
          }) } }] },
          status: 200,
        };
      },
      interceptors: { response: { use: () => {} } },
    };
  }
}
module.exports = { default: new Axios(), Axios, create: Axios.create };
`;
}

const axiosRequirePath = require.resolve("axios");
const mockAxiosModule = new Module(axiosRequirePath, module);
mockAxiosModule.filename = axiosRequirePath;
mockAxiosModule.paths = Module._nodeModulePaths(path.dirname(axiosRequirePath));
mockAxiosModule._compile(buildMockAxiosSource(), axiosRequirePath);
Module._cache[axiosRequirePath] = mockAxiosModule;

// ====================================================================
// Mock @google/genai to succeed (Gemini fallback works)
// ====================================================================

function buildMockGenAISource() {
  return `
class GoogleGenAI {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.models = {
      generateContent: async () => {
        global.__geminiMockCallCount = (global.__geminiMockCallCount || 0) + 1;
        return {
          text: JSON.stringify({
            customerName: "Fallback Customer",
            summary: "Fallback analysis via Gemini",
            language: "English",
            interestStatus: "interested",
            callOutcome: "normal",
            followUpRequired: false,
            callbackDate: null,
            callbackTime: null,
            callbackReason: null,
            nextAction: null,
          }),
        };
      },
    };
  }
}
module.exports = { GoogleGenAI };
`;

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(buildMockGenAISource(), genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

// Clear callAnalysis from cache AFTER both mocks are cached
delete Module._cache[require.resolve("../services/callAnalysis")];

const { analyzeCall } = require("../services/callAnalysis");

const {
  connectSuiteDb,
  disconnectTestDb,
} = require("./testDbHelper");

// ====================================================================
// TEST SCENARIOS
// ====================================================================

const CONVERSATION = [
  { type: "user", text: "Hello, I want to know about Tejo EV pricing." },
  { type: "assistant", text: "Price starts at 95,000 rupees." },
  { type: "user", text: "Can you call me back tomorrow?" },
];

async function runScenario(name, nvidiaMode, expectedProvider, expectedModel) {
  global.__nvidiaMockMode = nvidiaMode;

  const startTime = Date.now();
  try {
    const result = await analyzeCall(CONVERSATION);
    const latencyMs = Date.now() - startTime;

    const provider = result._provider;
    const model = result._model;
    const geminiCalls = global.__geminiMockCallCount || 0;

    const passed =
      provider === expectedProvider &&
      model === expectedModel;

    console.log(
      passed ? "PASS" : "FAIL",
      `| ${name} | Provider: ${provider}/${model} | Gemini calls: ${geminiCalls} | ${latencyMs}ms`
    );

    if (!passed) {
      console.log(
        `  Expected: ${expectedProvider}/${expectedModel}, Got: ${provider}/${model}`
      );
    }

    return passed;
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    console.log(
      `FAIL | ${name} | Error: ${error.message} | ${latencyMs}ms`
    );
    return false;
  }
}

async function main() {
  await connectSuiteDb("provider");

  console.log("=".repeat(70));
  console.log("FALLBACK VERIFICATION TEST");
  console.log("NVIDIA → Gemini fallback with mocked failures");
  console.log("=".repeat(70));
  console.log("");

  const results = [];

  // Scenario 1: NVIDIA success → NVIDIA handles it
  results.push(await runScenario(
    "NVIDIA success",
    "success",
    "nvidia",
    "nvidia/nemotron-3.5-lightning-30b-a3b"
  ));

  // Scenario 2: NVIDIA 429 → falls back to Gemini
  results.push(await runScenario(
    "NVIDIA 429 rate limit",
    "429",
    "gemini",
    "gemini-3.5-flash-lite"
  ));

  // Scenario 3: NVIDIA 500 → falls back to Gemini
  results.push(await runScenario(
    "NVIDIA 500 server error",
    "500",
    "gemini",
    "gemini-3.5-flash-lite"
  ));

  // Scenario 4: NVIDIA timeout → falls back to Gemini
  results.push(await runScenario(
    "NVIDIA timeout",
    "timeout",
    "gemini",
    "gemini-3.5-flash-lite"
  ));

  // Scenario 5: NVIDIA invalid response → falls back to Gemini
  results.push(await runScenario(
    "NVIDIA invalid JSON",
    "invalid",
    "gemini",
    "gemini-3.5-flash-lite"
  ));

  // Scenario 6: NVIDIA circuit breaker open → falls back to Gemini
  console.log("");
  console.log("Testing circuit breaker...");

  // Cause 3 consecutive failures to open circuit breaker
  global.__nvidiaMockMode = "timeout";
  for (let i = 0; i < 3; i++) {
    try {
      await analyzeCall(CONVERSATION);
    } catch (e) {
      // Expected to fail
    }
  }

  // Switch to success mode - circuit breaker should be open
  global.__nvidiaMockMode = "success";
  const cbStart = Date.now();
  try {
    const result = await analyzeCall(CONVERSATION);
    const latencyMs = Date.now() - cbStart;
    const provider = result._provider;
    const model = result._model;

    const passed = provider === "gemini";
    console.log(
      passed ? "PASS" : "FAIL",
      `| NVIDIA circuit breaker open | Provider: ${provider}/${model} | ${latencyMs}ms`
    );
    results.push(passed);
  } catch (error) {
    console.log(
      `FAIL | NVIDIA circuit breaker open | Error: ${error.message}`
    );
    results.push(false);
  }

  // Summary
  const total = results.length;
  const passed = results.filter(r => r).length;
  const failed = total - passed;

  console.log("");
  console.log("=".repeat(70));
  console.log("FALLBACK TEST SUMMARY");
  console.log("=".repeat(70));
  console.log(`Total scenarios: ${total}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);

  if (failed > 0) {
    process.exit(1);
  }

  await disconnectTestDb();
  console.log("FALLBACK TEST COMPLETE");
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
