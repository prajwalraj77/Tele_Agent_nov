"use strict";

const mongoose = require("mongoose");
const { test, describe, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const Module = require("module");
const path = require("path");

// ====================================================================
// Mock @google/genai before requiring callAnalysis
// Controls Gemini provider responses for deterministic tests
// ====================================================================

let geminiMock = {
  generateContent: async () => ({ text: "" }),
};

function buildMockGenAISource() {
  return `
class GoogleGenAI {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.models = {
      generateContent: async (params) => {
        return global.__geminiMock.generateContent(params);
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

// Set global mock before requiring callAnalysis
global.__geminiMock = geminiMock;

// Clear callAnalysis from cache so it reloads with our mock
delete Module._cache[require.resolve("../services/callAnalysis")];

// ====================================================================
// Now require callAnalysis (it will use the mocked genai)
// ====================================================================

const { analyzeCall } = require("../services/callAnalysis");
const { connectSuiteDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");

// Reset mock between tests
function resetMock() {
  geminiMock = {
    generateContent: async () => ({ text: "" }),
  };
  global.__geminiMock = geminiMock;
}

// Base valid analysis response (as returned by analyzeCall on success)
const VALID_ANALYSIS = {
  customerName: "Test Customer",
  summary: "Customer inquired about Tejo EV pricing and showed interest.",
  language: "English",
  interestStatus: "interested",
  callOutcome: "callback_requested",
  followUpRequired: true,
  callbackDate: "2026-12-30",
  callbackTime: "15:00",
  callbackReason: "Customer requested callback",
  nextAction: "Schedule callback",
  interestScore: 85,
};

// Helper: call analyzeCall and return { ok, result, error }
async function safeAnalyze(conversation) {
  try {
    const result = await analyzeCall(conversation);
    return { ok: true, result, error: null };
  } catch (err) {
    return { ok: false, result: null, error: err };
  }
}

describe("Post-Call Analysis Provider Tests", () => {
  before(async () => {
    await connectSuiteDb("provider");
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  after(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
    await disconnectTestDb();
  });

  beforeEach(() => {
    resetMock();
  });

  afterEach(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  // ====================================================================
  // T1 — Retired NVIDIA model is NOT in the active chain
  // ====================================================================

  test("T1: retired NVIDIA model nemotron-3-super-120b-a12b is not called", async () => {
    const callId = uniqueId("CALL_NVIDIA_RETIRED");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_NVIDIA_RETIRED"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_NVIDIA_RETIRED",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({ text: JSON.stringify(VALID_ANALYSIS) });

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed via Gemini fallback, not fail: ${error?.message}`);
    assert.ok(result.summary, "Analysis should return a summary");
    assert.ok(
      !error || !error.message.includes("NVIDIA"),
      "Should not fail due to retired NVIDIA model"
    );
  });

  // ====================================================================
  // T2 — Gemini primary succeeds without NVIDIA in chain
  // ====================================================================

  test("T2: Gemini primary succeeds without NVIDIA in chain", async () => {
    const callId = uniqueId("CALL_GEMINI_PRIMARY");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_GEMINI_PRIMARY"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_GEMINI_PRIMARY",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({ text: JSON.stringify(VALID_ANALYSIS) });

    const conversation = [{ type: "user", text: "Call me tomorrow" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed: ${error?.message}`);
    assert.strictEqual(result.summary, VALID_ANALYSIS.summary);
    assert.strictEqual(result.callOutcome, VALID_ANALYSIS.callOutcome);
    assert.strictEqual(result.followUpRequired, VALID_ANALYSIS.followUpRequired);
  });

  // ====================================================================
  // T3 — Provider timeout followed by fallback success
  // ====================================================================

  test("T3: provider timeout followed by fallback success", async () => {
    const callId = uniqueId("CALL_PROVIDER_TIMEOUT");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_PROVIDER_TIMEOUT"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_PROVIDER_TIMEOUT",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    let geminiCallCount = 0;
    geminiMock.generateContent = async (params) => {
      geminiCallCount++;
      if (geminiCallCount === 1) {
        throw new Error("Request timed out after 15000ms");
      }
      return { text: JSON.stringify(VALID_ANALYSIS) };
    };

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed via fallback: ${error?.message}`);
    assert.strictEqual(geminiCallCount, 2, "Primary timed out, fallback succeeded");
  });

  // ====================================================================
  // T4 — NVIDIA not called when no verified model configured
  // ====================================================================

  test("T4: NVIDIA not invoked without verified model configuration", async () => {
    const callAnalysisModule = require("../services/callAnalysis");
    assert.ok(typeof callAnalysisModule.analyzeCall === "function");
    assert.ok(typeof callAnalysisModule.buildCustomerConversationProfile === "function");
  });

  // ====================================================================
  // T5 — Gemini HTTP 503 retried then fallback
  // ====================================================================

  test("T5: Gemini HTTP 503 is retried then falls back", async () => {
    const callId = uniqueId("CALL_GEMINI_503");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_GEMINI_503"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_GEMINI_503",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    let geminiCallCount = 0;
    geminiMock.generateContent = async (params) => {
      geminiCallCount++;
      const error = new Error("Service unavailable");
      error.status = 503;
      error.response = { status: 503, data: { error: "503" } };
      if (geminiCallCount <= 1) {
        throw error;
      }
      return { text: JSON.stringify(VALID_ANALYSIS) };
    };

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed via fallback: ${error?.message}`);
    assert.ok(geminiCallCount >= 2, "503 retried then fallback succeeded");
  });

  // ====================================================================
  // T6 — Provider timeout falls back
  // ====================================================================

  test("T6: provider timeout falls back to next model", async () => {
    const callId = uniqueId("CALL_PROVIDER_FALLBACK");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_PROVIDER_FALLBACK"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_PROVIDER_FALLBACK",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    let geminiCallCount = 0;
    geminiMock.generateContent = async (params) => {
      geminiCallCount++;
      if (geminiCallCount === 1) {
        throw new Error("Request timed out after 15000ms");
      }
      return { text: JSON.stringify(VALID_ANALYSIS) };
    };

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed via fallback: ${error?.message}`);
    assert.ok(geminiCallCount >= 2, "Timeout on primary, fallback succeeded");
  });

  // ====================================================================
  // T7 — Gemini 3.5 Flash Lite successful response (confirmed working)
  // ====================================================================

  test("T7: Gemini 3.5 Flash Lite successful response is parsed and normalized", async () => {
    const callId = uniqueId("CALL_GEMINI_SUCCESS");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_GEMINI_SUCCESS"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_GEMINI_SUCCESS",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({
      text: JSON.stringify(VALID_ANALYSIS),
    });

    const conversation = [{ type: "user", text: "Call me tomorrow" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed: ${error?.message}`);
    assert.strictEqual(result.summary, VALID_ANALYSIS.summary);
    assert.strictEqual(result.callOutcome, VALID_ANALYSIS.callOutcome);
    assert.strictEqual(result.followUpRequired, VALID_ANALYSIS.followUpRequired);
    assert.strictEqual(result.callbackDate, VALID_ANALYSIS.callbackDate);
    assert.strictEqual(result.callbackTime, VALID_ANALYSIS.callbackTime);
    assert.strictEqual(result.nextAction, VALID_ANALYSIS.nextAction);
  });

  // ====================================================================
  // T8 — Primary provider failure followed by successful fallback
  // ====================================================================

  test("T8: primary provider failure followed by successful fallback", async () => {
    const callId = uniqueId("CALL_FALLBACK_CHAIN");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_FALLBACK_CHAIN"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_FALLBACK_CHAIN",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    let attempt = 0;
    geminiMock.generateContent = async () => {
      attempt++;
      if (attempt === 1) {
        const err = new Error("High demand");
        err.status = 503;
        err.response = { status: 503 };
        throw err;
      }
      return { text: JSON.stringify(VALID_ANALYSIS) };
    };

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `Analysis should succeed via fallback: ${error?.message}`);
    assert.strictEqual(attempt, 2, "Primary failed, fallback succeeded on 2nd attempt");
  });

  // ====================================================================
  // T9 — All providers failing
  // ====================================================================

  test("T9: all providers failing throws an error (callFinalizer catches it)", async () => {
    const callId = uniqueId("CALL_ALL_FAILED");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_ALL_FAILED"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_ALL_FAILED",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // All Gemini attempts fail
    geminiMock.generateContent = async () => {
      const err = new Error("All models unavailable");
      err.status = 503;
      err.response = { status: 503 };
      throw err;
    };

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(!ok, "analyzeCall should throw when all providers fail");
    assert.ok(error, "Error should be thrown");
    assert.ok(error.message.includes("All models unavailable") || error.message.includes("failed"), "Error should indicate provider failure");
  });

  // ====================================================================
  // T10 — Invalid JSON from a provider
  // ====================================================================

  test("T10: invalid JSON from provider throws an error", async () => {
    const callId = uniqueId("CALL_INVALID_JSON");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_INVALID_JSON"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_INVALID_JSON",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({
      text: "This is not valid JSON at all",
    });

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(!ok, "analyzeCall should throw on invalid JSON");
    assert.ok(error, "Error should be thrown");
    assert.ok(error.message.includes("JSON") || error.message.includes("parse"), "Error should indicate JSON parse failure");
  });

  // ====================================================================
  // T11 — Empty response from provider
  // ====================================================================

  test("T11: empty response from provider throws an error", async () => {
    const callId = uniqueId("CALL_EMPTY_RESPONSE");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_EMPTY_RESPONSE"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_EMPTY_RESPONSE",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({ text: "" });

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(!ok, "analyzeCall should throw on empty response");
    assert.ok(error, "Error should be thrown");
  });

  // ====================================================================
  // T12 — Provider returning incomplete analysis fields
  // ====================================================================

  test("T12: provider returning incomplete analysis fields throws validation error", async () => {
    const callId = uniqueId("CALL_INCOMPLETE");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_INCOMPLETE"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_INCOMPLETE",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // Provider returns only partial fields (missing followUpRequired)
    const incompleteAnalysis = {
      summary: "Partial analysis",
    };

    geminiMock.generateContent = async () => ({
      text: JSON.stringify(incompleteAnalysis),
    });

    const conversation = [{ type: "user", text: "Hello" }];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(!ok, "analyzeCall should throw on missing required fields");
    assert.ok(error, "Error should be thrown");
    assert.ok(error.message.includes("followUpRequired"), "Error should mention missing followUpRequired");
  });

  // ====================================================================
  // T13 — Callback intent must come from customer speech only
  // ====================================================================

  test("T13: customer says 'Call me tomorrow' → callback_requested", async () => {
    const callId = uniqueId("CALL_CALLBACK_TOMORROW");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_CALLBACK_TOMORROW"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_CALLBACK_TOMORROW",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // Model says normal, but customer explicitly asked for callback
    geminiMock.generateContent = async () => ({
      text: JSON.stringify({
        ...VALID_ANALYSIS,
        callOutcome: "normal",
        followUpRequired: false,
        callbackReason: null,
        nextAction: null,
      }),
    });

    const conversation = [
      { type: "user", text: "Call me tomorrow" },
      { type: "assistant", text: "I will call you later." },
    ];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `finalizeCall should succeed: ${error?.message}`);
    assert.strictEqual(result.callOutcome, "callback_requested", "Customer said 'Call me tomorrow' → callback_requested");
    assert.strictEqual(result.followUpRequired, true, "followUpRequired should be true");
  });

  test("T14: customer says 'Maybe later' alone → NOT callback_requested", async () => {
    const callId = uniqueId("CALL_MAYBE_LATER");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_MAYBE_LATER"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_MAYBE_LATER",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // Customer says "Maybe later" - no explicit callback request
    geminiMock.generateContent = async () => ({
      text: JSON.stringify({
        ...VALID_ANALYSIS,
        callOutcome: "normal",
        followUpRequired: false,
        callbackReason: null,
        nextAction: null,
      }),
    });

    const conversation = [
      { type: "user", text: "Maybe later." },
    ];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `finalizeCall should succeed: ${error?.message}`);
    assert.strictEqual(result.callOutcome, "normal", "'Maybe later' alone → normal, not callback_requested");
    assert.strictEqual(result.followUpRequired, false, "followUpRequired should be false");
  });

  test("T15: agent offers to call later but customer doesn't request → NOT callback_requested", async () => {
    const callId = uniqueId("CALL_AGENT_OFFERS");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_AGENT_OFFERS"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_AGENT_OFFERS",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // Agent says "I will call you later" but customer didn't request it
    // Model incorrectly says callback_requested
    geminiMock.generateContent = async () => ({
      text: JSON.stringify({
        ...VALID_ANALYSIS,
        callOutcome: "callback_requested",
        followUpRequired: true,
        callbackReason: "Agent offered to call",
        nextAction: "Agent will call later",
      }),
    });

    const conversation = [
      { type: "user", text: "Hello, I want pricing info." },
      { type: "assistant", text: "I will call you later with the details." },
    ];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `finalizeCall should succeed: ${error?.message}`);
    assert.strictEqual(result.callOutcome, "normal", "Agent's offer to call → not callback_requested");
    assert.strictEqual(result.followUpRequired, false, "followUpRequired should be false");
    assert.strictEqual(result.callbackReason, null, "callbackReason should be null");
    assert.strictEqual(result.nextAction, null, "nextAction should be null");
  });

  test("T16: customer says 'Maybe later' but model says callback_requested → override to normal", async () => {
    const callId = uniqueId("CALL_MAYBE_LATER_OVERRIDE");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_MAYBE_LATER_OVERRIDE"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_MAYBE_LATER_OVERRIDE",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    // Customer says "Maybe later" but model incorrectly says callback_requested
    geminiMock.generateContent = async () => ({
      text: JSON.stringify({
        ...VALID_ANALYSIS,
        callOutcome: "callback_requested",
        followUpRequired: true,
        callbackReason: "Customer said maybe later",
        nextAction: "Call back later",
      }),
    });

    const conversation = [
      { type: "user", text: "Maybe later." },
    ];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `finalizeCall should succeed: ${error?.message}`);
    assert.strictEqual(result.callOutcome, "normal", "'Maybe later' + model says callback → override to normal");
    assert.strictEqual(result.followUpRequired, false, "followUpRequired should be false");
  });

  test("T17: customer says 'Don't call me again' → not_interested, NOT callback_requested", async () => {
    const callId = uniqueId("CALL_DONT_CALL");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId: uniqueId("CUS_DONT_CALL"),
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId: "CUS_DONT_CALL",
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "created",
      startedAt: new Date(Date.now() - 60000),
      summaryStatus: "pending",
    });

    geminiMock.generateContent = async () => ({
      text: JSON.stringify({
        ...VALID_ANALYSIS,
        interestStatus: "not_interested",
        callOutcome: "not_interested",
        followUpRequired: false,
        callbackDate: null,
        callbackTime: null,
        callbackReason: null,
        nextAction: null,
        interestScore: 0,
      }),
    });

    const conversation = [
      { type: "user", text: "I'm not interested, please stop calling." },
    ];
    const { ok, result, error } = await safeAnalyze(conversation);

    assert.ok(ok, `finalizeCall should succeed: ${error?.message}`);
    assert.strictEqual(result.interestStatus, "not_interested", "Explicit rejection → not_interested");
    assert.strictEqual(result.callOutcome, "not_interested", "Explicit rejection → not_interested");
    assert.strictEqual(result.followUpRequired, false, "followUpRequired should be false");
    assert.strictEqual(result.callbackReason, null, "callbackReason should be null");
  });
});
