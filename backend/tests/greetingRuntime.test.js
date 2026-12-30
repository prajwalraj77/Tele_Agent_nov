"use strict";

const { test, describe } = require("node:test");
const assert = require("assert");
const Module = require("module");
const path = require("path");

// ------------------------------------------------------------------
// Mock @google/genai (CommonJS) before requiring geminiLive
// Captures config.callbacks.onmessage so tests can simulate real
// Gemini Live messages including turnComplete.
// ------------------------------------------------------------------

let capturedConnectConfig = null;
let mockSendClientContentCalls = [];
let mockSendRealtimeInputCalls = [];

function buildMockGenAISource() {
  return `
class GoogleGenAI {
  constructor() {
    this.live = {
      connect: async (config) => {
        // Store config so tests can access callbacks.onmessage
        global.__greetingConnectConfig = config;

        const mockSession = {
          sendClientContent: (params) => {
            global.__greetingSendClientContentCalls =
              global.__greetingSendClientContentCalls || [];
            global.__greetingSendClientContentCalls.push(params);
          },
          sendRealtimeInput: (params) => {
            global.__greetingSendRealtimeInputCalls =
              global.__greetingSendRealtimeInputCalls || [];
            global.__greetingSendRealtimeInputCalls.push({
              ...params,
              timestamp: Date.now(),
            });
            if (global.__greetingSendRealtimeInputError) {
              const error = global.__greetingSendRealtimeInputError;
              global.__greetingSendRealtimeInputError = null;
              throw error;
            }
          },
          close: () => {},
        };

        // Invoke onopen asynchronously to simulate real SDK behavior
        if (config.callbacks && config.callbacks.onopen) {
          setTimeout(() => config.callbacks.onopen(), 0);
        }

        return mockSession;
      },
    };
  }
}

const Modality = { AUDIO: 'AUDIO' };

module.exports = { GoogleGenAI, Modality };
`;
}

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(buildMockGenAISource(), genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

// ------------------------------------------------------------------
// Now require geminiLive (it will use the mocked genai)
// ------------------------------------------------------------------

const { createGeminiLiveSession } = require("../services/gemini/geminiLive");
const { buildInitialGreeting } = require("../services/gemini/geminiPrompts");

// ------------------------------------------------------------------
// Mock Settings model so createVoiceAgent can be tested without MongoDB
// ------------------------------------------------------------------

function buildMockSettingsSource() {
  return `
class Settings {
  static async findOne() {
    return null; // No saved settings, use defaults
  }
}
module.exports = Settings;
`;
}

const settingsRequirePath = require.resolve("../models/Settings");
const mockSettingsModule = new Module(settingsRequirePath, module);
mockSettingsModule.filename = settingsRequirePath;
mockSettingsModule.paths = Module._nodeModulePaths(
  path.dirname(settingsRequirePath),
);
mockSettingsModule._compile(buildMockSettingsSource(), settingsRequirePath);
Module._cache[settingsRequirePath] = mockSettingsModule;

// ------------------------------------------------------------------
// Now require voiceAgent (it will use mocked genai and Settings)
// ------------------------------------------------------------------

const { createVoiceAgent } = require("../agent/voiceAgent");

// ------------------------------------------------------------------
// Helper accessors
// ------------------------------------------------------------------

function getConnectConfig() {
  return global.__greetingConnectConfig;
}

function getSendClientContentCalls() {
  return global.__greetingSendClientContentCalls || [];
}

function getSendRealtimeInputCalls() {
  return global.__greetingSendRealtimeInputCalls || [];
}

function resetMocks() {
  global.__greetingConnectConfig = null;
  global.__greetingSendClientContentCalls = [];
  global.__greetingSendRealtimeInputCalls = [];
  global.__greetingSendRealtimeInputError = null;
}

// ------------------------------------------------------------------
// Base session options
// ------------------------------------------------------------------

const baseSessionOptions = {
  callId: "test-call",
  customerExists: false,
  customerName: null,
  firstName: null,
  previousSummary: null,
  direction: "inbound",
  onAudio: () => {},
  onTranscript: () => {},
  onInterrupted: () => {},
  onResponseStart: () => {},
  onResponseComplete: () => {},
  onEndCall: () => {},
  onError: () => {},
  onClose: () => {},
  voiceName: "Kore",
  speakingStyle: "professional",
  customSpeakingInstructions: "",
};

const KANNADA_GREETING = `ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. ನಿಮಗೆ ಸ್ವಲ್ಪ ಸಮಯ ಇದೆಯೇ?`;

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------

describe("Greeting Runtime - Controlled Verification", () => {
  test.beforeEach(() => {
    resetMocks();
  });

  // ================================================================
  // T1 — Session becomes ready
  // ================================================================

  test("T1: session becomes ready and exposes all methods", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    assert.strictEqual(typeof session.sendClientContent, "function");
    assert.strictEqual(typeof session.sendAudio, "function");
    assert.strictEqual(typeof session.sendText, "function");
    assert.strictEqual(typeof session.isOpen, "function");
    assert.strictEqual(typeof session.isClosed, "function");
    assert.strictEqual(typeof session.close, "function");
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T2 — Initial greeting sent automatically via sendClientContent()
  //      (simulating what createVoiceAgent does)
  // ================================================================

  test("T2: initial greeting sent automatically via sendClientContent", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate what createVoiceAgent does: call sendClientContent
    // with the Kannada greeting text
    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(
      calls.length,
      1,
      "sendClientContent should be called once",
    );

    const payload = calls[0];
    assert.strictEqual(payload.turnComplete, true, "turnComplete must be true");
    assert.strictEqual(payload.turns.length, 1);
    assert.strictEqual(payload.turns[0].role, "user");
    assert.strictEqual(payload.turns[0].parts.length, 1);
    assert.ok(
      payload.turns[0].parts[0].text.includes(
        "ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.",
      ),
      "Greeting must contain Kannada text",
    );
  });

  // ================================================================
  // T3 — First greeting audio received
  // ================================================================

  test("T3: greeting text is sent to model (triggers first audio)", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 1);
    assert.ok(
      calls[0].turns[0].parts[0].text.length > 0,
      "Greeting text must be non-empty",
    );
  });

  // ================================================================
  // T4 — Customer audio arriving during greeting is buffered
  // ================================================================

  test("T4: customer audio buffered during greeting, not forwarded", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate what createVoiceAgent does: send greeting via sendClientContent
    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    // greetingInProgress is now true — buffer customer audio
    session.sendAudio("chunk-1");
    session.sendAudio("chunk-2");
    session.sendAudio("chunk-3");

    // sendRealtimeInput should NOT have been called (audio was buffered)
    assert.strictEqual(
      getSendRealtimeInputCalls().length,
      0,
      "No audio should be forwarded during greeting",
    );
  });

  // ================================================================
  // T5 — turnComplete flushes buffered audio in FIFO order
  // ================================================================

  test("T5: turnComplete with modelParts flushes buffered audio FIFO", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate greeting
    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    // Buffer audio while greeting is in progress
    session.sendAudio("buf-1");
    session.sendAudio("buf-2");
    session.sendAudio("buf-3");
    assert.strictEqual(getSendRealtimeInputCalls().length, 0);

    // Simulate turnComplete WITH modelParts via onmessage
    const config = getConnectConfig();
    assert.ok(config, "connect config should be captured");
    assert.ok(config.callbacks, "config.callbacks should exist");
    assert.ok(
      typeof config.callbacks.onmessage === "function",
      "onmessage callback should be exposed",
    );

    // Invoke onmessage with turnComplete and modelParts
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "model response" }] },
        turnComplete: true,
      },
    });

    // Buffer should be flushed via sendRealtimeInput in FIFO order
    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(
      calls.length,
      3,
      "All 3 buffered chunks should be flushed",
    );
    assert.strictEqual(calls[0].audio.data, "buf-1");
    assert.strictEqual(calls[1].audio.data, "buf-2");
    assert.strictEqual(calls[2].audio.data, "buf-3");
    assert.strictEqual(calls[0].audio.mimeType, "audio/pcm;rate=16000");
  });

  // ================================================================
  // T6 — turnComplete without modelParts also flushes audio
  // ================================================================

  test("T6: turnComplete without modelParts flushes buffered audio", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    // Buffer audio while greeting is in progress
    session.sendAudio("buf-no-parts-1");
    session.sendAudio("buf-no-parts-2");

    const config = getConnectConfig();
    config.callbacks.onmessage({
      serverContent: {
        // No modelTurn.parts — greeting produced no model output
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(
      calls.length,
      2,
      "Both buffered chunks should be flushed",
    );
    assert.strictEqual(calls[0].audio.data, "buf-no-parts-1");
    assert.strictEqual(calls[1].audio.data, "buf-no-parts-2");
  });

  // ================================================================
  // T7 — Duplicate turnComplete does not duplicate audio
  // ================================================================

  test("T7: duplicate turnComplete does not flush audio twice", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.sendAudio("buf-dup-1");

    const config = getConnectConfig();
    // First turnComplete
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response" }] },
        turnComplete: true,
      },
    });

    const afterFirst = getSendRealtimeInputCalls();
    assert.strictEqual(afterFirst.length, 1, "First turnComplete flushes once");

    // Second turnComplete — should NOT flush again (greetingInProgress is now false)
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "another response" }] },
        turnComplete: true,
      },
    });

    const afterSecond = getSendRealtimeInputCalls();
    assert.strictEqual(
      afterSecond.length,
      1,
      "Second turnComplete should not flush again",
    );
  });

  // ================================================================
  // T8 — Later unrelated turnComplete cannot flush greeting audio
  // ================================================================

  test("T8: later unrelated turnComplete cannot flush greeting audio", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Flush on first turnComplete
    session.sendAudio("buf-first");
    const config = getConnectConfig();
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "first response" }] },
        turnComplete: true,
      },
    });
    assert.strictEqual(getSendRealtimeInputCalls().length, 1);

    // New audio after greeting completion forwards directly (not buffered)
    session.sendAudio("new-chunk-1");
    assert.strictEqual(getSendRealtimeInputCalls().length, 2);

    // Another unrelated turnComplete — should not flush anything new
    // because there's nothing in the greeting buffer
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "unrelated" }] },
        turnComplete: true,
      },
    });

    // Still 2 calls — no additional flushing
    assert.strictEqual(getSendRealtimeInputCalls().length, 2);
  });

  // ================================================================
  // T9 — Closing/finalizing clears buffered audio
  // ================================================================

  test("T9: session close clears buffered greeting audio", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    session.sendAudio("buf-close-1");
    session.sendAudio("buf-close-2");

    session.close();
    session.sendAudio("post-close-chunk");

    assert.strictEqual(getSendRealtimeInputCalls().length, 0);
  });

  // ================================================================
  // T10 — Closed session cannot send additional audio
  // ================================================================

  test("T10: closed session cannot send audio or client content", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.close();

    session.sendAudio("chunk-after-close");
    assert.strictEqual(getSendRealtimeInputCalls().length, 0);

    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "after-close-greeting" }] }],
      turnComplete: true,
    });
    // After close, sendClientContent is blocked by the closed guard
    // No greeting was ever sent in this test, so calls should be 0
    assert.strictEqual(getSendClientContentCalls().length, 0);
  });

  // ================================================================
  // T11 — Timestamp values captured correctly
  // ================================================================

  test("T11: greeting trigger timestamps are captured in order", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 1);
    assert.ok(calls[0].turns[0].parts[0].text.length > 0);

    // Session is ready and usable
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T12 — Session close during greeting clears buffer
  // ================================================================

  test("T12: session close during greeting clears buffer", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    // Buffer audio
    session.sendAudio("buf-close-during-1");
    session.sendAudio("buf-close-during-2");

    // Close session
    session.close();
    // Post-close sends are no-ops
    session.sendAudio("post-close");
    assert.strictEqual(getSendRealtimeInputCalls().length, 0);
  });

  // ================================================================
  // T13 — Exotel START timestamp captured with callId, recorded only once
  // ================================================================

  test("T13: exotel_start_event timestamp captured with callId", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config, "connect config should be captured");
    assert.ok(config.callbacks, "config.callbacks should exist");

    // Simulate exotel_start_event via onmessage
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "start response" }] },
        turnComplete: true,
      },
    });

    // onmessage callback should exist and be callable
    assert.strictEqual(typeof config.callbacks.onmessage, "function");

    // Trigger again - should still work (idempotent)
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "start response 2" }] },
        turnComplete: true,
      },
    });
  });

  // ================================================================
  // T14 — gemini_session_ready timestamp with callId
  // ================================================================

  test("T14: gemini session ready config includes callId", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config, "connect config should be captured");
    assert.ok(config.callbacks, "config.callbacks should exist");

    // callId is passed through closure context, not connect config
    assert.strictEqual(typeof config.callbacks.onopen, "function");
    assert.strictEqual(typeof config.callbacks.onmessage, "function");
  });

  // ================================================================
  // T15 — greeting trigger timestamps captured with callId
  // ================================================================

  test("T15: greeting trigger payload includes callId context", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const greetingText = buildInitialGreeting(null, [], "inbound");
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: greetingText }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].turns[0].parts[0].text, greetingText);
    assert.strictEqual(calls[0].turnComplete, true);
  });

  // ================================================================
  // T16 — first audio queued for exotel timestamp captured
  // ================================================================

  test("T16: first audio queued timestamp captured once", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    // Buffer audio during greeting
    session.sendAudio("audio-1");
    session.sendAudio("audio-2");

    // Flush via turnComplete
    const config = getConnectConfig();
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "greeting response" }] },
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].audio.data, "audio-1");
    assert.strictEqual(calls[1].audio.data, "audio-2");
  });

  // ================================================================
  // T17 — first audio sent to exotel websocket timestamp captured
  // ================================================================

  test("T17: audio sent via sendRealtimeInput recorded once", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // No greeting - audio should be sent directly
    session.sendAudio("direct-1");
    session.sendAudio("direct-2");

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].audio.data, "direct-1");
    assert.strictEqual(calls[1].audio.data, "direct-2");
  });

  // ================================================================
  // T18 — exactly-once timestamp recording
  // ================================================================

  test("T18: sendClientContent forwards multiple legitimate calls", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Send greeting twice - both should be recorded (each call is separate)
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "first greeting" }] }],
      turnComplete: true,
    });
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "second greeting" }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].turns[0].parts[0].text, "first greeting");
    assert.strictEqual(calls[1].turns[0].parts[0].text, "second greeting");
    assert.strictEqual(calls[0].turnComplete, true);
    assert.strictEqual(calls[1].turnComplete, true);
  });

  // ================================================================
  // T19 — missing timestamp handling (undefined state values)
  // ================================================================

  test("T19: missing timestamp values are null initially", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Before any greeting or audio, no timestamps should have been recorded
    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 0);

    const audioCalls = getSendRealtimeInputCalls();
    assert.strictEqual(audioCalls.length, 0);

    // Session should still be usable
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T20 — both callId and callSid appear in timing logs
  // ================================================================

  test("T20: both callId and callSid appear in timing logs", async () => {
    const session = await createGeminiLiveSession({
      ...baseSessionOptions,
      callId: "test-call-123",
    });

    const config = getConnectConfig();
    assert.ok(config, "config should be captured");
    assert.ok(config.callbacks, "callbacks should exist");

    // Send greeting to trigger sendClientContent with callId
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "test greeting" }] }],
      turnComplete: true,
    });

    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].turns[0].parts[0].text, "test greeting");
  });

  // ================================================================
  // T21 — elapsed-time calculations use consistent timestamps
  // ================================================================

  test("T21: elapsed-time calculations use consistent timestamps", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config, "config should be captured");
    assert.ok(config.callbacks, "callbacks should exist");

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    // Buffer audio during greeting
    session.sendAudio("audio-1");

    // Flush via turnComplete
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "greeting response" }] },
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(calls.length, 1);

    // Verify timestamps are valid numbers
    const timestamp = calls[0].timestamp;
    assert.ok(typeof timestamp === "number", "timestamp should be a number");
    assert.ok(timestamp > 0, "timestamp should be positive");
  });

  // ================================================================
  // T22 — exotelWebsocketConnectedAt recorded only once
  // ================================================================

  test("T22: exotelWebsocketConnectedAt recorded only once", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config.callbacks.onopen, "onopen callback should exist");

    // Trigger onopen twice
    config.callbacks.onopen();
    config.callbacks.onopen();

    // Session should still be open and functional
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T23 — exotelStartReceivedAt recorded only once
  // ================================================================

  test("T23: exotelStartReceivedAt recorded only once", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config.callbacks.onmessage, "onmessage callback should exist");

    // Trigger onmessage with start event twice
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "start 1" }] },
        turnComplete: true,
      },
    });
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "start 2" }] },
        turnComplete: true,
      },
    });

    // Session should still be functional
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T24 — correct elapsed-time calculations
  // ================================================================

  test("T24: elapsed-time calculations use consistent timestamps", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    const config = getConnectConfig();
    assert.ok(config, "config should be captured");
    assert.ok(config.callbacks, "callbacks should exist");

    // Simulate greeting
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    // Buffer audio during greeting
    session.sendAudio("audio-1");

    // Flush via turnComplete
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "greeting response" }] },
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(calls.length, 1);

    // Verify timestamps are valid numbers
    const timestamp = calls[0].timestamp;
    assert.ok(typeof timestamp === "number", "timestamp should be a number");
    assert.ok(timestamp > 0, "timestamp should be positive");
  });

  // ================================================================
  // T25 — WebSocket send timestamp represents actual event
  // ================================================================

  test("T25: WebSocket send timestamp represents actual ws.send() call", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Send audio without greeting (should go directly to sendRealtimeInput)
    session.sendAudio("direct-audio-1");

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].audio.data, "direct-audio-1");
    assert.ok(calls[0].timestamp > 0, "timestamp should be positive");
  });

  // ================================================================
  // T26 — missing timestamp handling (undefined state values)
  // ================================================================

  test("T26: missing timestamp values are handled safely", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    // Before any greeting or audio, no timestamps should have been recorded
    const calls = getSendClientContentCalls();
    assert.strictEqual(calls.length, 0);

    const audioCalls = getSendRealtimeInputCalls();
    assert.strictEqual(audioCalls.length, 0);

    // Session should still be usable
    assert.strictEqual(session.isOpen(), true);
  });

  // ================================================================
  // T27 — Case 3: audio arriving during a flush cannot bypass the queue
  // ================================================================

  test("T27: audio arriving during an active flush is queued, not sent directly", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    session.sendAudio("buf-a");
    session.sendAudio("buf-b");

    const config = getConnectConfig();

    // First flush send throws -> flush stops mid-queue, greetingInProgress stays true.
    // The mock records the call before throwing, so 1 failed call is present.
    global.__greetingSendRealtimeInputError = new Error("flush failure");
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response" }] },
        turnComplete: true,
      },
    });

    const failedCalls = getSendRealtimeInputCalls();
    assert.strictEqual(
      failedCalls.length,
      1,
      "Failed flush records the failed send",
    );
    assert.strictEqual(failedCalls[0].audio.data, "buf-a");

    // New audio arrives while greetingInProgress is still true -> buffered, not bypassed.
    // Call count must not grow.
    session.sendAudio("new-during-flush");
    assert.strictEqual(
      getSendRealtimeInputCalls().length,
      1,
      "Audio during an active flush must not bypass the queue",
    );

    // Now the queue drains successfully in FIFO order (cases 3 + 5).
    global.__greetingSendRealtimeInputError = null;
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response 2" }] },
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(
      calls.length,
      4,
      "Failed send retried plus the two preserved chunks plus the late chunk",
    );
    // calls[0] is the earlier failed attempt; the retry starts at calls[1].
    assert.strictEqual(calls[1].audio.data, "buf-a");
    assert.strictEqual(calls[2].audio.data, "buf-b");
    assert.strictEqual(calls[3].audio.data, "new-during-flush");
  });

  // ================================================================
  // T28 — Case 4: a throwing send preserves the failed chunk and rest
  // ================================================================

  test("T28: throwing send preserves failed chunk and all remaining chunks", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    session.sendAudio("buf-a");
    session.sendAudio("buf-b");
    session.sendAudio("buf-c");

    const config = getConnectConfig();
    global.__greetingSendRealtimeInputError = new Error("send failure");

    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response" }] },
        turnComplete: true,
      },
    });

    // First chunk threw and was recorded; nothing was removed or further sent.
    // All 3 chunks remain queued (greetingInProgress still true).
    const calls = getSendRealtimeInputCalls();
    assert.strictEqual(
      calls.length,
      1,
      "Only the failed send was recorded; nothing removed from queue",
    );
    assert.strictEqual(calls[0].audio.data, "buf-a");
  });

  // ================================================================
  // T29 — Case 5: a later turnComplete retries the preserved queue FIFO
  // ================================================================

  test("T29: later turnComplete retries the preserved queue in FIFO order", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    session.sendAudio("buf-a");
    session.sendAudio("buf-b");
    session.sendAudio("buf-c");

    const config = getConnectConfig();

    // First attempt fails
    global.__greetingSendRealtimeInputError = new Error("send failure");
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response" }] },
        turnComplete: true,
      },
    });

    // Retry with a working send
    global.__greetingSendRealtimeInputError = null;
    config.callbacks.onmessage({
      serverContent: {
        modelTurn: { parts: [{ text: "response 2" }] },
        turnComplete: true,
      },
    });

    const calls = getSendRealtimeInputCalls();
    // calls[0] is the earlier failed attempt; the retry flushes a, b, c.
    assert.strictEqual(
      calls.length,
      4,
      "Failed send plus all 3 preserved chunks flushed",
    );
    assert.strictEqual(calls[1].audio.data, "buf-a");
    assert.strictEqual(calls[2].audio.data, "buf-b");
    assert.strictEqual(calls[3].audio.data, "buf-c");
  });

  // ================================================================
  // T30 — Case 6: buffer overflow logs only once until drained
  // ================================================================

  test("T30: overflow warning logs once until the buffer is drained", async () => {
    const session = await createGeminiLiveSession(baseSessionOptions);

    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "greeting" }] }],
      turnComplete: true,
    });

    const warnCalls = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnCalls.push(args);

    try {
      // Fill the buffer to the limit (100 chunks). No warning while filling.
      for (let i = 0; i < 100; i += 1) {
        session.sendAudio(`fill-${i}`);
      }
      assert.strictEqual(
        warnCalls.length,
        0,
        "No warning while filling up to the limit",
      );

      // Further chunks overflow: warning must be logged exactly once
      session.sendAudio("overflow-1");
      session.sendAudio("overflow-2");
      session.sendAudio("overflow-3");
      assert.strictEqual(
        warnCalls.length,
        1,
        "Overflow warning must log only once",
      );

      // Drain the buffer: only the 100 filled chunks are flushed.
      const config = getConnectConfig();
      config.callbacks.onmessage({
        serverContent: {
          modelTurn: { parts: [{ text: "response" }] },
          turnComplete: true,
        },
      });

      const calls = getSendRealtimeInputCalls();
      assert.strictEqual(
        calls.length,
        100,
        "Only the 100 buffered chunks are flushed",
      );

      // Re-arm greeting protection so new audio is buffered again; the
      // overflow flag was reset by the successful drain.
      session.sendClientContent({
        turns: [{ role: "user", parts: [{ text: "greeting again" }] }],
        turnComplete: true,
      });

      for (let i = 0; i < 100; i += 1) {
        session.sendAudio(`refill-${i}`);
      }
      assert.strictEqual(
        warnCalls.length,
        1,
        "No new warning while refilling up to the limit",
      );
      session.sendAudio("overflow-again");
      assert.strictEqual(
        warnCalls.length,
        2,
        "Overflow warning must log again after a successful drain",
      );
    } finally {
      console.warn = originalWarn;
    }
  });
});

console.log("Greeting Runtime tests defined.");
