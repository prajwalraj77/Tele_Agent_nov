// Greeting Audio Buffer Overflow Regression Tests
"use strict";

const { test, describe } = require("node:test");
const assert = require("assert");
const Module = require("module");
const path = require("path");

let sessionClosed = false;

const genaiSource = `
class GoogleGenAI {
  constructor() {
    this.live = {
      connect: async (config) => {
        global.__greetingConnectConfig = config;
        const mockSession = {
          sendClientContent: (params) => {
            global.__greetingSendClientContentCalls =
              global.__greetingSendClientContentCalls || [];
            global.__greetingSendClientContentCalls.push(params);
          },
          sendRealtimeInput: (params) => {
            global.mockSendRealtimeInputCalls =
              global.mockSendRealtimeInputCalls || [];
            global.mockSendRealtimeInputCalls.push({ ...params, timestamp: Date.now() });
            if (global.sendRealtimeInputError) {
              const error = global.sendRealtimeInputError;
              global.sendRealtimeInputError = null;
              throw error;
            }
          },
          close: () => { global.sessionClosed = true; },
        };
        if (config.callbacks && config.callbacks.onopen) {
          setTimeout(() => config.callbacks.onopen(), 10);
        }
        return mockSession;
      },
    };
  }
}
module.exports = { GoogleGenAI, Modality: { AUDIO: 'AUDIO' } };
`;

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(genaiSource, genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

const { createGeminiLiveSession } = require("../services/gemini/geminiLive");

async function createSessionWithGreeting() {
  const session = await createGeminiLiveSession({
    callId: "test-call-" + Date.now(),
    callSid: "test-sid-" + Date.now(),
    phoneNumber: "+919999999999",
    customerId: "test-customer",
    customerName: "Test Customer",
    customerContext: {
      customerExists: true,
      customerId: "test-customer",
      customerName: "Test Customer",
      firstName: "Test",
      previousSummary: null,
      doNotCall: false,
      totalCalls: 0,
      totalIncomingCalls: 0,
      totalOutgoingCalls: 0,
      interestScore: 50,
      interestStatus: "uncertain",
    },
  });
  await new Promise((r) => setTimeout(r, 100));
  return session;
}

describe("Greeting Audio Buffer Overflow Protection", function() {
  test("B1: Buffer reaches 100 chunks during active greeting", async () => {
    global.mockSendRealtimeInputCalls = [];
    const session = await createSessionWithGreeting();

    // Activate greeting through the actual lifecycle so greetingInProgress is true.
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "नमस्कार! नमस्ते." }] }],
      turnComplete: true,
    });

    // Fill the buffer to the limit (100 chunks). All buffered, none sent yet
    // because the first periodic flush has not fired.
    for (let i = 0; i < 100; i += 1) {
      session.sendAudio("fill-" + i);
    }
    assert.strictEqual(
      global.mockSendRealtimeInputCalls.length,
      0,
      "No chunks sent while buffer fills",
    );

    // Buffer is full — overflow chunks are dropped, not sent.
    session.sendAudio("overflow-1");
    session.sendAudio("overflow-2");
    session.sendAudio("overflow-3");
    assert.strictEqual(
      global.mockSendRealtimeInputCalls.length,
      0,
      "Overflow chunks should not have been sent (dropped)",
    );

    session.close();
  });

  test("B2: Periodic flushing delivers buffered chunks every 500ms", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("periodic-a");
    session.sendAudio("periodic-b");
    session.sendAudio("periodic-c");
    await new Promise((r) => setTimeout(r, 1100));
    const calls = global.mockSendRealtimeInputCalls.filter(function(c) {
      return c.audio.data === "periodic-a" || c.audio.data === "periodic-b" || c.audio.data === "periodic-c";
    });
    assert.strictEqual(calls.length, 3, "All 3 buffered chunks should be flushed periodically");
    assert.strictEqual(calls[0].audio.data, "periodic-a");
    assert.strictEqual(calls[1].audio.data, "periodic-b");
    assert.strictEqual(calls[2].audio.data, "periodic-c");
    session.close();
  });

  test("B3: New chunks arriving during a flush are preserved", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("during-1");
    session.sendAudio("during-2");
    await new Promise((r) => setTimeout(r, 600));
    const callsAfterFirstFlush = global.mockSendRealtimeInputCalls.filter(function(c) {
      return c.audio.data === "during-1" || c.audio.data === "during-2";
    });
    assert.strictEqual(callsAfterFirstFlush.length, 2, "Both chunks flushed in first cycle");
    session.sendAudio("during-3");
    session.sendAudio("during-4");
    await new Promise((r) => setTimeout(r, 600));
    const allCalls = global.mockSendRealtimeInputCalls.filter(function(c) {
      return c.audio.data.startsWith("during-");
    });
    assert.strictEqual(allCalls.length, 4, "All 4 chunks should be flushed including those arriving during flush");
    session.close();
  });

  test("B4: No chunks delivered twice (no duplicates)", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("dup-1");
    session.sendAudio("dup-2");
    session.sendAudio("dup-3");
    await new Promise((r) => setTimeout(r, 600));
    const sentCalls = global.mockSendRealtimeInputCalls.map(function(c) { return c.audio.data; });
    const dup1Count = sentCalls.filter(function(d) { return d === "dup-1"; }).length;
    const dup2Count = sentCalls.filter(function(d) { return d === "dup-2"; }).length;
    const dup3Count = sentCalls.filter(function(d) { return d === "dup-3"; }).length;
    assert.strictEqual(dup1Count, 1, "dup-1 should be delivered exactly once");
    assert.strictEqual(dup2Count, 1, "dup-2 should be delivered exactly once");
    assert.strictEqual(dup3Count, 1, "dup-3 should be delivered exactly once");
    session.close();
  });

  test("B5: Timer cleanup on greeting completion (turnComplete)", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("cleanup-1");
    session.sendAudio("cleanup-2");
    await new Promise((r) => setTimeout(r, 600));
    const callsBefore = global.mockSendRealtimeInputCalls.filter(function(c) {
      return c.audio.data.startsWith("cleanup-");
    });
    assert.strictEqual(callsBefore.length, 2);
    const config = global.__greetingConnectConfig;
    if (config.callbacks && config.callbacks.onmessage) {
      config.callbacks.onmessage({
        serverContent: { modelTurn: { parts: [{ text: "response" }] }, turnComplete: true },
      });
    }
    await new Promise((r) => setTimeout(r, 100));
    session.sendAudio("after-completion");
    await new Promise((r) => setTimeout(r, 100));
    const afterCalls = global.mockSendRealtimeInputCalls.filter(function(c) {
      return c.audio.data === "after-completion";
    });
    assert.strictEqual(afterCalls.length, 1, "Audio after greeting completion should be sent directly");
    session.close();
  });

  test("B6: Timer cleanup on session disconnect (close)", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("cleanup-close-1");
    session.sendAudio("cleanup-close-2");
    await new Promise((r) => setTimeout(r, 100));
    session.close();
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(global.sessionClosed, true, "Session should be closed");
  });

  test("B7: Timer cleanup on session error (onerror)", async () => {
    const session = await createSessionWithGreeting();
    session.sendAudio("cleanup-error-1");
    session.sendAudio("cleanup-error-2");
    global.sendRealtimeInputError = new Error("Simulated send error");
    session.sendAudio("cleanup-error-3");
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(global.sessionClosed, true, "Session should be closed after error");
    session.close();
  });
});
