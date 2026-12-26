'use strict';

const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, clearTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const { finalizeCall } = require("../services/call/callFinalizer");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");

function makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt, claimed = false, applied = false, finalizationClaimedAt = null }) {
  return new Call({
    callId,
    customerId,
    phoneNumber,
    direction: "outbound",
    source: "bulk",
    status: "created",
    startedAt,
    endedAt,
    durationSeconds: 60,
    summaryStatus: "pending",
    finalizationClaimed: claimed,
    customerProjectionApplied: applied,
    finalizationClaimedAt,
  });
}

function makeMockRes() {
  let statusCode = 200;
  let body = null;
  return {
    status(code) { statusCode = code; return this; },
    json(data) { body = data; return this; },
    get status() { return statusCode; },
    get body() { return body; },
  };
}

describe("Transcript persistence integration (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  test("conversation entries are persisted to Call document on finalization", async () => {
    const customerId = uniqueId("CUS_TRANSCRIPT");
    const callId = uniqueId("CALL_TRANSCRIPT");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    const conversation = [
      {
        type: "assistant",
        text: "नमस्कार! नानू तेभो ईव कडून कळे करतोये.",
        status: "completed",
        turnId: 1,
        timestamp: Date.now() - 60000,
        eventSequence: 1,
        languageCode: "kn",
      },
      {
        type: "user",
        text: "ईव्ही4 प्रो चे किंमत सांगावे?",
        status: "completed",
        turnId: 2,
        timestamp: Date.now() - 30000,
        eventSequence: 2,
        languageCode: "mr",
      },
      {
        type: "assistant",
        text: "ईव्ही4 प्रो चे किंमत १.५ लाख रुपये आहे.",
        status: "completed",
        turnId: 3,
        timestamp: Date.now(),
        eventSequence: 3,
        languageCode: "mr",
      },
    ];

    // Mock analyzeCall to avoid real AI calls
    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;
    callAnalysisModule.analyzeCall = async () => ({
      interestStatus: "interested",
      interestScore: 70,
      summary: "Customer inquired about E4 Pro pricing.",
      callOutcome: "normal",
      language: "mr",
      customerName: null,
      callbackReason: null,
      followUpRequired: false,
    });

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } = require("../services/call/callFinalizer");

    try {
      const result = await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation,
        reason: "stop",
        callOutcome: null,
      });

      assert.strictEqual(result.summaryStatus, "completed");

      // Reload Call document and verify conversation persistence
      const persistedCall = await Call.findOne({ callId }).lean();
      assert.ok(persistedCall, "Call record should exist");
      assert.strictEqual(persistedCall.summaryStatus, "completed");

      // Verify conversation entries are preserved
      assert.ok(Array.isArray(persistedCall.conversation), "conversation should be an array");
      assert.strictEqual(persistedCall.conversation.length, 3, "should have 3 conversation entries");

      // Verify first entry (assistant greeting in Kannada)
      assert.strictEqual(persistedCall.conversation[0].type, "assistant");
      assert.strictEqual(persistedCall.conversation[0].text, "नमस्कार! नानू तेभो ईव कडून कळे करतोये.");
      assert.strictEqual(persistedCall.conversation[0].turnId, 1);
      assert.strictEqual(persistedCall.conversation[0].languageCode, "kn");

      // Verify second entry (customer query in Marathi)
      assert.strictEqual(persistedCall.conversation[1].type, "user");
      assert.strictEqual(persistedCall.conversation[1].text, "ईव्ही4 प्रो चे किंमत सांगावे?");
      assert.strictEqual(persistedCall.conversation[1].turnId, 2);
      assert.strictEqual(persistedCall.conversation[1].languageCode, "mr");

      // Verify third entry (assistant response in Marathi)
      assert.strictEqual(persistedCall.conversation[2].type, "assistant");
      assert.strictEqual(persistedCall.conversation[2].text, "ईव्ही4 प्रो चे किंमत १.५ लाख रुपये आहे.");
      assert.strictEqual(persistedCall.conversation[2].turnId, 3);
      assert.strictEqual(persistedCall.conversation[2].languageCode, "mr");

      // Verify timestamps are preserved (numbers)
      assert.ok(typeof persistedCall.conversation[0].timestamp === "number");
      assert.ok(typeof persistedCall.conversation[1].timestamp === "number");
      assert.ok(typeof persistedCall.conversation[2].timestamp === "number");

      // Verify eventSequence is preserved
      assert.strictEqual(persistedCall.conversation[0].eventSequence, 1);
      assert.strictEqual(persistedCall.conversation[1].eventSequence, 2);
      assert.strictEqual(persistedCall.conversation[2].eventSequence, 3);
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });

  test("retry finalization does not duplicate conversation entries", async () => {
    const customerId = uniqueId("CUS_TRANSCRIPT_RETRY");
    const callId = uniqueId("CALL_TRANSCRIPT_RETRY");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    const conversation = [
      {
        type: "assistant",
        text: "नमस्कार! तेभो ईव कडून कळे करतोये.",
        status: "completed",
        turnId: 1,
        timestamp: Date.now() - 60000,
        eventSequence: 1,
        languageCode: "kn",
      },
    ];

    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;
    callAnalysisModule.analyzeCall = async () => ({
      interestStatus: "interested",
      interestScore: 70,
      summary: "Test call.",
      callOutcome: "normal",
      language: "kn",
      customerName: null,
      callbackReason: null,
      followUpRequired: false,
    });

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } = require("../services/call/callFinalizer");

    try {
      // First finalization
      await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation,
        reason: "stop",
        callOutcome: null,
      });

      // Retry finalization (duplicate)
      await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation,
        reason: "stop",
        callOutcome: null,
      });

      // Reload and verify no duplicates
      const persistedCall = await Call.findOne({ callId }).lean();
      assert.strictEqual(persistedCall.summaryStatus, "completed");
      assert.ok(Array.isArray(persistedCall.conversation));
      assert.strictEqual(persistedCall.conversation.length, 1, "should have exactly 1 conversation entry after retry");
      assert.strictEqual(persistedCall.conversation[0].text, "नमस्कार! तेभो ईव कडून कळे करतोये.");
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });

  test("empty conversation is persisted as empty array", async () => {
    const customerId = uniqueId("CUS_TRANSCRIPT_EMPTY");
    const callId = uniqueId("CALL_TRANSCRIPT_EMPTY");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;
    callAnalysisModule.analyzeCall = async () => ({
      interestStatus: "uncertain",
      interestScore: null,
      summary: "No conversation.",
      callOutcome: "no_response",
      language: null,
      customerName: null,
      callbackReason: null,
      followUpRequired: false,
    });

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } = require("../services/call/callFinalizer");

    try {
      const result = await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });

      assert.strictEqual(result.summaryStatus, "completed");

      const persistedCall = await Call.findOne({ callId }).lean();
      assert.ok(Array.isArray(persistedCall.conversation));
      assert.strictEqual(persistedCall.conversation.length, 0, "empty conversation should be persisted as empty array");
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });
});
