require("dotenv").config({ path: require("path").resolve("backend/.env") });

const Module = require("module");
const path = require("path");

// Mock @google/genai to succeed
function buildMockGenAISource() {
  return 'class GoogleGenAI { constructor(config) { this.apiKey = config.apiKey; this.models = { generateContent: async () => { global.__geminiCallCount = (global.__geminiCallCount || 0) + 1; return { text: JSON.stringify({ customerName: "Fallback", summary: "Fallback", language: "English", interestStatus: "interested", callOutcome: "normal", followUpRequired: false, callbackDate: null, callbackTime: null, callbackReason: null, nextAction: null }); }; }; }; } module.exports = { GoogleGenAI }; ';
}

const genaiPath = require.resolve("@google/genai");
const m = new Module(genaiPath, module);
m.filename = genaiPath;
m.paths = Module._nodeModulePaths(path.dirname(genaiPath));
m._compile(buildMockGenAISource(), genaiPath);
Module._cache[genaiPath] = m;

// Mock axios to always fail (simulating NVIDIA down)
function buildMockAxiosSource() {
  return 'class Axios { static create() { return { post: async () => { const err = new Error("Service unavailable"); err.status = 503; err.response = { status: 503 }; throw err; }; }; } } module.exports = { default: new Axios(), Axios, create: Axios.create };';
}

const axiosPath = require.resolve("axios");
const m2 = new Module(axiosPath, module);
m2.filename = axiosPath;
m2.paths = Module._nodeModulePaths(path.dirname(axiosPath));
m2._compile(buildMockAxiosSource(), axiosPath);
Module._cache[axiosPath] = m2;

delete Module._cache[require.resolve("../services/callAnalysis")];

const { analyzeCall } = require("../services/callAnalysis");
const { connectSuiteDb, disconnectTestDb } = require("./testDbHelper");

const CONVERSATION = [
  { type: "user", text: "Hello, I want pricing info." },
  { type: "assistant", text: "Price starts at 95,000 rupees." },
];

async function main() {
  await connectSuiteDb("provider");

  console.log("Testing NVIDIA failure -> Gemini fallback...");
  try {
    const result = await analyzeCall(CONVERSATION);
    console.log("PASS | Fallback to Gemini worked");
    console.log("  Provider:", result._provider);
    console.log("  Model:", result._model);
    console.log("  Interest:", result.interestStatus);
    console.log("  Outcome:", result.callOutcome);
  } catch (error) {
    console.log("FAIL | Fallback failed:", error.message);
    process.exit(1);
  }

  await disconnectTestDb();
  console.log("FALLBACK TEST COMPLETE");
}

main().catch(err => { console.error("Fatal:", err); process.exit(1); });
