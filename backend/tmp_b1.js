// Isolated B1 reproduction
const { test, describe } = require('node:test');
const assert = require('assert');
const Module = require('module');
const path = require('path');

function buildMockGenAISource() {
  return `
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
}

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(buildMockGenAISource(), genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

const { createGeminiLiveSession } = require("./services/gemini/geminiLive");

async function createSessionWithGreeting() {
  const session = await createGeminiLiveSession({
    callId: "test-call-" + Date.now(),
    callSid: "test-sid-" + Date.now(),
    phoneNumber: "+919999999999",
    customerId: "test-customer",
    customerName: "Test Customer",
    customerContext: { customerExists: true, customerId: "test-customer", customerName: "Test Customer", firstName: "Test", previousSummary: null, doNotCall: false, totalCalls: 0, totalIncomingCalls: 0, totalOutgoingCalls: 0, interestScore: 50, interestStatus: "uncertain" },
  });
  await new Promise((r) => setTimeout(r, 100));
  return session;
}

describe("isolated B1", () => {
  test("B1", async () => {
    global.mockSendRealtimeInputCalls = [];
    const session = await createSessionWithGreeting();
    session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: "नमस्कार! नमस्ते." }] }],
      turnComplete: true,
    });
    console.log("after sendClientContent, greetingInProgress via buffer check");
    for (let i = 0; i < 100; i += 1) {
      session.sendAudio("fill-" + i);
    }
    console.log("calls after fill:", global.mockSendRealtimeInputCalls.length);
    assert.strictEqual(global.mockSendRealtimeInputCalls.length, 0, "No chunks sent while buffer fills");
    session.sendAudio("overflow-1");
    session.sendAudio("overflow-2");
    session.sendAudio("overflow-3");
    console.log("calls after overflow:", global.mockSendRealtimeInputCalls.length);
    assert.strictEqual(global.mockSendRealtimeInputCalls.length, 0, "Overflow chunks should not have been sent (dropped)");
    session.close();
    console.log("B1 PASSED");
    process.exit(0);
  });
});
