// ============================================================
// CALL MONITOR TESTS
// ============================================================
// Tests for the call monitoring service:
// - Call registration
// - Customer transcript events
// - AI response events
// - Token usage tracking
// - Interruption tracking
// - Call completion and stats
// - Event emission
// - CALL_DEBUG_LOGGING env var control
// ============================================================

const { test, describe, beforeEach } = require("node:test");
const assert = require("assert");
const { callMonitor, CallMonitor } = require("./monitor");

// Reset the monitor between tests
function resetMonitor() {
  callMonitor.calls.clear();
  callMonitor.listeners("call.started").forEach((l) =>
    callMonitor.removeListener("call.started", l)
  );
  callMonitor.listeners("customer.transcript").forEach((l) =>
    callMonitor.removeListener("customer.transcript", l)
  );
  callMonitor.listeners("ai.transcript").forEach((l) =>
    callMonitor.removeListener("ai.transcript", l)
  );
  callMonitor.listeners("ai.response_started").forEach((l) =>
    callMonitor.removeListener("ai.response_started", l)
  );
  callMonitor.listeners("ai.response_completed").forEach((l) =>
    callMonitor.removeListener("ai.response_completed", l)
  );
  callMonitor.listeners("call.interrupted").forEach((l) =>
    callMonitor.removeListener("call.interrupted", l)
  );
  callMonitor.listeners("token.usage").forEach((l) =>
    callMonitor.removeListener("token.usage", l)
  );
  callMonitor.listeners("call.completed").forEach((l) =>
    callMonitor.removeListener("call.completed", l)
  );
}

describe("Call Monitor", () => {
  beforeEach(() => {
    resetMonitor();
  });

  describe("registerCall", () => {
    test("creates a call record with initial state", () => {
      const event = callMonitor.registerCall("CALL_001", {
        callType: "outbound",
        direction: "inbound",
        source: "exotel",
        phoneNumber: "+919999999999",
        customerId: "CUS_001",
        customerName: "Test Customer",
      });

      assert.strictEqual(event.event, "call.started");
      assert.strictEqual(event.callId, "CALL_001");
      assert.ok(event.timestamp);
      assert.strictEqual(event.callType, "outbound");
      assert.strictEqual(event.direction, "inbound");
      assert.strictEqual(event.source, "exotel");
      assert.strictEqual(event.phoneNumber, "+919999999999");
      assert.strictEqual(event.customerId, "CUS_001");
      assert.strictEqual(event.customerName, "Test Customer");
    });

    test("getCall returns the registered call", () => {
      callMonitor.registerCall("CALL_002", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      const call = callMonitor.getCall("CALL_002");
      assert.ok(call);
      assert.strictEqual(call.callId, "CALL_002");
      assert.strictEqual(call.callType, "inbound");
      assert.strictEqual(call.customerUtterances, 0);
      assert.strictEqual(call.aiResponses, 0);
      assert.strictEqual(call.interruptions, 0);
      assert.strictEqual(call.inputTokens, 0);
      assert.strictEqual(call.outputTokens, 0);
      assert.strictEqual(call.totalTokens, 0);
    });

    test("getCall returns null for unknown call", () => {
      assert.strictEqual(callMonitor.getCall("CALL_NONE"), null);
    });
  });

  describe("customerTranscript", () => {
    test("records customer transcript and increments counter", () => {
      callMonitor.registerCall("CALL_003", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      const event = callMonitor.customerTranscript("CALL_003", {
        text: "Hello, I want to know about E4 Pro",
        languageCode: "en",
        turnId: 1,
        eventSequence: 1,
        timestamp: Date.now(),
      });

      assert.strictEqual(event.event, "customer.transcript");
      assert.strictEqual(event.callId, "CALL_003");
      assert.strictEqual(event.text, "Hello, I want to know about E4 Pro");
      assert.strictEqual(event.languageCode, "en");
      assert.strictEqual(event.turnId, 1);

      const call = callMonitor.getCall("CALL_003");
      assert.strictEqual(call.customerUtterances, 1);
    });

    test("multiple customer transcripts increment counter", () => {
      callMonitor.registerCall("CALL_004", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      callMonitor.customerTranscript("CALL_004", {
        text: "First message",
        languageCode: "en",
        turnId: 1,
        eventSequence: 1,
      });

      callMonitor.customerTranscript("CALL_004", {
        text: "Second message",
        languageCode: "en",
        turnId: 2,
        eventSequence: 2,
      });

      const call = callMonitor.getCall("CALL_004");
      assert.strictEqual(call.customerUtterances, 2);
    });
  });

  describe("aiTranscript", () => {
    test("records AI transcript", () => {
      callMonitor.registerCall("CALL_005", {
        callType: "outbound",
        direction: "outbound",
        source: "browser",
      });

      const event = callMonitor.aiTranscript("CALL_005", {
        text: "Hello, this is Tejo EV calling",
        languageCode: "en",
        turnId: 1,
        eventSequence: 1,
      });

      assert.strictEqual(event.event, "ai.transcript");
      assert.strictEqual(event.callId, "CALL_005");
      assert.strictEqual(event.text, "Hello, this is Tejo EV calling");
      assert.strictEqual(event.languageCode, "en");
      assert.strictEqual(event.turnId, 1);
    });
  });

  describe("aiResponseStarted and aiResponseCompleted", () => {
    test("tracks AI response timing", () => {
      callMonitor.registerCall("CALL_006", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      const startEvent = callMonitor.aiResponseStarted("CALL_006", {
        turnId: 1,
        timestampMs: Date.now(),
      });

      assert.strictEqual(startEvent.event, "ai.response_started");
      assert.strictEqual(startEvent.callId, "CALL_006");
      assert.strictEqual(startEvent.turnId, 1);
      assert.ok(startEvent.timestampMs);

      // Simulate some time passing
      const startTime = startEvent.timestampMs;

      const completeEvent = callMonitor.aiResponseCompleted("CALL_006", {
        turnId: 1,
        responseDurationMs: 1500,
        timestampMs: Date.now(),
      });

      assert.strictEqual(completeEvent.event, "ai.response_completed");
      assert.strictEqual(completeEvent.callId, "CALL_006");
      assert.strictEqual(completeEvent.turnId, 1);
      assert.strictEqual(completeEvent.responseDurationMs, 1500);

      const call = callMonitor.getCall("CALL_006");
      assert.strictEqual(call.aiResponses, 1);
      assert.strictEqual(call.fastestResponse, 1500);
      assert.strictEqual(call.slowestResponse, 1500);
      assert.strictEqual(call.responseLatencies.length, 1);
      assert.strictEqual(call.responseLatencies[0], 1500);
    });

    test("tracks fastest and slowest response", () => {
      callMonitor.registerCall("CALL_007", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      callMonitor.aiResponseCompleted("CALL_007", {
        turnId: 1,
        responseDurationMs: 1000,
        timestampMs: Date.now(),
      });

      callMonitor.aiResponseCompleted("CALL_007", {
        turnId: 2,
        responseDurationMs: 500,
        timestampMs: Date.now(),
      });

      callMonitor.aiResponseCompleted("CALL_007", {
        turnId: 3,
        responseDurationMs: 2000,
        timestampMs: Date.now(),
      });

      const call = callMonitor.getCall("CALL_007");
      assert.strictEqual(call.aiResponses, 3);
      assert.strictEqual(call.fastestResponse, 500);
      assert.strictEqual(call.slowestResponse, 2000);
      assert.strictEqual(call.responseLatencies.length, 3);

      const avg =
        call.responseLatencies.reduce((a, b) => a + b, 0) /
        call.responseLatencies.length;
      assert.strictEqual(Math.round(avg * 100) / 100, 1166.67);
    });
  });

  describe("callInterrupted", () => {
    test("records interruption event", () => {
      callMonitor.registerCall("CALL_008", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      const event = callMonitor.callInterrupted("CALL_008", {
        interruptedTurnId: 2,
        source: "customer",
        aiAudioStopped: true,
        customerSpeechCaptured: true,
        aiResumed: false,
        timestampMs: Date.now(),
      });

      assert.strictEqual(event.event, "call.interrupted");
      assert.strictEqual(event.callId, "CALL_008");
      assert.strictEqual(event.interruptedTurnId, 2);
      assert.strictEqual(event.source, "customer");
      assert.strictEqual(event.aiAudioStopped, true);
      assert.strictEqual(event.customerSpeechCaptured, true);
      assert.strictEqual(event.aiResumed, false);

      const call = callMonitor.getCall("CALL_008");
      assert.strictEqual(call.interruptions, 1);
    });

    test("multiple interruptions increment counter", () => {
      callMonitor.registerCall("CALL_009", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      callMonitor.callInterrupted("CALL_009", {
        interruptedTurnId: 1,
        source: "customer",
        aiAudioStopped: true,
        customerSpeechCaptured: true,
        aiResumed: false,
        timestampMs: Date.now(),
      });

      callMonitor.callInterrupted("CALL_009", {
        interruptedTurnId: 3,
        source: "customer",
        aiAudioStopped: true,
        customerSpeechCaptured: false,
        aiResumed: true,
        timestampMs: Date.now(),
      });

      const call = callMonitor.getCall("CALL_009");
      assert.strictEqual(call.interruptions, 2);
    });
  });

  describe("callCompleted", () => {
    test("marks call as completed with stats", () => {
      callMonitor.registerCall("CALL_010", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
        callStartedAt: Date.now() - 60000,
      });

      const event = callMonitor.callCompleted("CALL_010", {
        durationMs: 60000,
        customerUtteranceCount: 5,
        aiResponseCount: 4,
        interruptionCount: 1,
        inputTokens: 150,
        outputTokens: 300,
        totalTokens: 450,
        fastestResponse: 500,
        slowestResponse: 2000,
        finalCallStatus: "completed",
        transcriptPersistence: "saved",
        analysisStatus: "completed",
      });

      assert.strictEqual(event.event, "call.completed");
      assert.strictEqual(event.callId, "CALL_010");
      assert.strictEqual(event.durationMs, 60000);
      assert.strictEqual(event.customerUtteranceCount, 5);
      assert.strictEqual(event.aiResponseCount, 4);
      assert.strictEqual(event.interruptionCount, 1);
      assert.strictEqual(event.inputTokens, 150);
      assert.strictEqual(event.outputTokens, 300);
      assert.strictEqual(event.totalTokens, 450);
      assert.strictEqual(event.fastestResponse, 500);
      assert.strictEqual(event.slowestResponse, 2000);
      assert.strictEqual(event.finalCallStatus, "completed");
      assert.strictEqual(event.transcriptPersistence, "saved");
      assert.strictEqual(event.analysisStatus, "completed");

      const call = callMonitor.getCall("CALL_010");
      assert.strictEqual(call.finalized, true);
      assert.ok(call.finalizedAt);
    });
  });

  describe("getCallStats", () => {
    test("returns comprehensive stats", () => {
      callMonitor.registerCall("CALL_011", {
        callType: "outbound",
        direction: "outbound",
        source: "browser",
        callStartedAt: Date.now() - 120000,
      });

      callMonitor.aiResponseCompleted("CALL_011", {
        turnId: 1,
        responseDurationMs: 800,
        timestampMs: Date.now(),
      });

      callMonitor.aiResponseCompleted("CALL_011", {
        turnId: 2,
        responseDurationMs: 1200,
        timestampMs: Date.now(),
      });

      callMonitor.tokenUsage("CALL_011", {
        inputTokens: 200,
        outputTokens: 400,
        source: "estimate",
        isEstimate: true,
      });

      const stats = callMonitor.getCallStats("CALL_011");

      assert.strictEqual(stats.callId, "CALL_011");
      assert.strictEqual(stats.customerUtteranceCount, 0);
      assert.strictEqual(stats.aiResponseCount, 2);
      assert.strictEqual(stats.interruptionCount, 0);
      assert.strictEqual(stats.inputTokens, 200);
      assert.strictEqual(stats.outputTokens, 400);
      assert.strictEqual(stats.totalTokens, 600);
      assert.strictEqual(stats.fastestResponse, 800);
      assert.strictEqual(stats.slowestResponse, 1200);
      assert.strictEqual(stats.averageResponseMs, 1000);
    });

    test("returns null for unknown call", () => {
      assert.strictEqual(callMonitor.getCallStats("CALL_NONE"), null);
    });
  });

  describe("getAllCalls", () => {
    test("returns all calls with stats", () => {
      callMonitor.registerCall("CALL_020", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      callMonitor.registerCall("CALL_021", {
        callType: "outbound",
        direction: "outbound",
        source: "browser",
      });

      const allCalls = callMonitor.getAllCalls();
      assert.strictEqual(allCalls.length, 2);

      const callIds = allCalls.map((c) => c.callId).sort();
      assert.deepStrictEqual(callIds, ["CALL_020", "CALL_021"]);
    });
  });

  describe("event emission", () => {
    test("emits events via EventEmitter", () => {
      const events = [];

      callMonitor.on("call.started", (event) => {
        events.push(event);
      });

      callMonitor.registerCall("CALL_EVT_001", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      assert.strictEqual(events.length, 1);
      assert.strictEqual(events[0].event, "call.started");
      assert.strictEqual(events[0].callId, "CALL_EVT_001");
    });

    test("customer.transfer event is emitted", () => {
      const events = [];

      callMonitor.on("customer.transcript", (event) => {
        events.push(event);
      });

      callMonitor.registerCall("CALL_EVT_002", {
        callType: "inbound",
        direction: "inbound",
        source: "browser",
      });

      callMonitor.customerTranscript("CALL_EVT_002", {
        text: "Hello",
        languageCode: "en",
        turnId: 1,
        eventSequence: 1,
        timestamp: Date.now(),
      });

      assert.strictEqual(events.length, 1);
      assert.strictEqual(events[0].event, "customer.transcript");
      assert.strictEqual(events[0].callId, "CALL_EVT_002");
      assert.strictEqual(events[0].text, "Hello");
    });
  });

  describe("CALL_DEBUG_LOGGING env var", () => {
    test("is disabled by default", () => {
      const originalEnv = process.env.CALL_DEBUG_LOGGING;
      delete process.env.CALL_DEBUG_LOGGING;

      const monitor = new CallMonitor();
      assert.strictEqual(monitor.enabled, false);

      process.env.CALL_DEBUG_LOGGING = originalEnv;
    });

    test("is enabled when CALL_DEBUG_LOGGING=true", () => {
      const originalEnv = process.env.CALL_DEBUG_LOGGING;
      process.env.CALL_DEBUG_LOGGING = "true";

      const monitor = new CallMonitor();
      assert.strictEqual(monitor.enabled, true);

      process.env.CALL_DEBUG_LOGGING = originalEnv;
    });

    test("can be enabled and disabled", () => {
      const monitor = new CallMonitor();
      assert.strictEqual(monitor.enabled, false);

      monitor.enable();
      assert.strictEqual(monitor.enabled, true);

      monitor.disable();
      assert.strictEqual(monitor.enabled, false);
    });
  });
});
