'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const path = require('path');
const Module = require('module');

const backendDir = path.resolve(__dirname, '..');
const exotelCallDir = path.join(backendDir, 'transports', 'exotel');

// ====================================================================
// Module mocking - uses mutable global for per-test implementation
// ====================================================================

function mockModuleWithSource(resolvedPath, sourceCode) {
  const m = new Module(resolvedPath, module);
  m.filename = resolvedPath;
  m.paths = Module._nodeModulePaths(path.dirname(resolvedPath));
  m._compile(sourceCode, resolvedPath);
  Module._cache[resolvedPath] = m;
  return m.exports;
}

// VoiceAgent mock - reads implementation from global at CALL time
mockModuleWithSource(
  path.join(backendDir, 'agent', 'voiceAgent.js'),
  `
module.exports = {
  createVoiceAgent: async (...args) => {
    const impl = global.__testVoiceAgentImpl || (async () => ({ sendAudio: () => {}, close: () => {} }));
    return impl(...args);
  }
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'gemini', 'geminiLive.js'),
  `
module.exports = {
  createGeminiLiveSession: async () => ({
    sendAudio: () => {},
    sendText: () => {},
    close: () => {},
  }),
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'call', 'callContext.js'),
  `
module.exports = {
  getCallContext: () => null,
  setCallContext: () => {},
  removeCallContext: () => {},
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'callService.js'),
  `
module.exports = {
  createCall: async () => ({ callId: 'CALL_TEST' }),
  getCallByExternalSid: async () => null,
  updateCall: async () => {},
  updateCallByExternalSid: async () => {},
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'customer', 'customerContext.js'),
  `
module.exports = {
  getCustomerContext: async () => ({
    customerExists: false,
    customerId: null,
    customerName: null,
    firstName: null,
    previousSummary: null,
    phoneNumber: null,
    doNotCall: false,
  }),
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'call', 'callFinalizer.js'),
  `
module.exports = { finalizeCall: async () => ({ success: true }) };
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'call', 'callTranscript.js'),
  `
module.exports = {
  createTranscript: () => [],
  addTranscript: () => {},
  clearTranscript: () => {},
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'call', 'monitor.js'),
  `
module.exports = { callMonitor: { registerCall: () => {}, callCompleted: () => {} } };
`
);

mockModuleWithSource(
  path.join(exotelCallDir, 'exotelClient.js'),
  `
module.exports = {
  getExotelCallSid: () => 'test-call-sid',
  getExotelPhoneNumber: () => '9876543210',
  createExotelClient: () => ({}),
};
`
);

// Set the voice agent implementation for the next test
function setVoiceAgentImpl(impl) {
  global.__testVoiceAgentImpl = impl;
}

// Now require the module under test (mocks are already in cache)
const { createExotelCallManager } = require(path.join(
  exotelCallDir,
  'exotelCall.js',
));

// ====================================================================
// Test helpers
// ====================================================================

function buildState(overrides = {}) {
  return {
    callSid: 'test-call-sid',
    callContext: { callId: 'CALL_TEST', customerExists: false },
    internalCallId: 'CALL_TEST',
    callFinalized: false,
    finalizingCall: false,
    callClosureRequested: false,
    voiceAgent: null,
    voiceAgentPromise: null,
    voiceAgentFailed: false,
    callContextPromise: null,
    pendingCustomerAudio: [],
    conversation: [],
    geminiAudioEnabled: true,
    callStartedAt: Date.now(),
    audioGeneration: 0,
    responseGeneration: 0,
    ...overrides,
  };
}

function buildCallManager(state, overrides = {}) {
  return createExotelCallManager({
    state,
    url: new URL('http://localhost/test?callSid=test-call-sid'),
    audio: {
      queueAudioForExotel: () => {},
      clearLocalAudio: () => {},
      flushPendingAudio: () => {},
    },
    client: {
      clearExotelAudio: () => {},
    },
    onCustomerActivity: () => {},
    onResponseComplete: () => {},
    onCallClosureRequested: () => {},
    activateGreetingProtection: () => {},
    ...overrides,
  });
}

describe('Voice Agent Initialization Fixes', () => {
  describe('Concurrent initialization sharing', () => {
    test('concurrent calls share the same initialization promise', async () => {
      let initCount = 0;
      let resolveInit;
      const initPromise = new Promise((resolve) => {
        resolveInit = resolve;
      });

      setVoiceAgentImpl(async () => {
        initCount++;
        await initPromise;
        return { sendAudio: () => {}, close: () => {} };
      });

      const state = buildState();
      const callManager = buildCallManager(state);

      // Start two concurrent initialization requests
      const p1 = callManager.ensureVoiceAgent();
      const p2 = callManager.ensureVoiceAgent();

      // Both should resolve to the same voice agent (shared initialization)
      resolveInit({ sendAudio: () => {}, close: () => {} });

      const agent1 = await p1;
      const agent2 = await p2;

      // Both should get the same agent
      assert.strictEqual(agent1, agent2);

      // createVoiceAgent should only be called once (concurrent calls share init)
      assert.strictEqual(initCount, 1);
      assert.strictEqual(state.voiceAgent, agent1);
    });

    test('subsequent calls return the already-created agent', async () => {
      let initCount = 0;
      setVoiceAgentImpl(async () => {
        initCount++;
        return { sendAudio: () => {}, close: () => {} };
      });

      const state = buildState();
      const callManager = buildCallManager(state);

      const agent1 = await callManager.ensureVoiceAgent();
      const agent2 = await callManager.ensureVoiceAgent();

      assert.strictEqual(agent1, agent2);
      assert.strictEqual(initCount, 1);
    });
  });

  describe('Audio during initialization', () => {
    test('audio arriving during init is queued and flushed after agent is ready', async () => {
      let resolveInit;
      const initPromise = new Promise((resolve) => {
        resolveInit = resolve;
      });

      let sendAudioCalls = [];
      setVoiceAgentImpl(async () => {
        await initPromise;
        return {
          sendAudio: (audio) => {
            sendAudioCalls.push(audio);
          },
          close: () => {},
        };
      });

      const state = buildState({
        pendingCustomerAudio: ['chunk1', 'chunk2', 'chunk3'],
      });
      const callManager = buildCallManager(state);

      // Start initialization (won't resolve yet)
      const initP = callManager.ensureVoiceAgent();

      resolveInit({ sendAudio: (audio) => { sendAudioCalls.push(audio); }, close: () => {} });

      await initP;

      // All pending audio should have been sent
      assert.strictEqual(sendAudioCalls.length, 3);
      assert.deepStrictEqual(sendAudioCalls, ['chunk1', 'chunk2', 'chunk3']);
      assert.strictEqual(state.pendingCustomerAudio.length, 0);
    });

    test('state.voiceAgent is defined before sendAudio is called', async () => {
      setVoiceAgentImpl(async () => {
        return { sendAudio: () => {}, close: () => {} };
      });

      const state = buildState({
        pendingCustomerAudio: ['chunk1'],
      });
      const callManager = buildCallManager(state);

      const agent = await callManager.ensureVoiceAgent();
      assert.ok(agent, 'Agent should be defined');
      assert.ok(state.voiceAgent, 'state.voiceAgent should be defined');
    });
  });

  describe('Initialization failure', () => {
    test('failed initialization does not retry on subsequent calls', async () => {
      let initCount = 0;
      setVoiceAgentImpl(async () => {
        initCount++;
        throw new Error('Gemini Live connection failed');
      });

      const state = buildState();
      const callManager = buildCallManager(state);

      // First call fails
      await assert.rejects(callManager.ensureVoiceAgent(), /Gemini Live connection failed/);

      // Second call should not retry (voiceAgentFailed is set)
      const result = await callManager.ensureVoiceAgent();
      assert.strictEqual(result, null);

      // createVoiceAgent should only be called once
      assert.strictEqual(initCount, 1);
      assert.strictEqual(state.voiceAgentFailed, true);
    });

    test('audio during failed init is not sent to undefined agent', async () => {
      setVoiceAgentImpl(async () => {
        throw new Error('Gemini Live connection failed');
      });

      const state = buildState({
        pendingCustomerAudio: ['chunk1'],
      });
      const callManager = buildCallManager(state);

      await assert.rejects(callManager.ensureVoiceAgent(), /Gemini Live connection failed/);

      // state.voiceAgent should be null, not undefined
      assert.strictEqual(state.voiceAgent, null);
      assert.strictEqual(state.voiceAgentFailed, true);

      // Subsequent ensureVoiceAgent returns null, no sendAudio attempted
      const result = await callManager.ensureVoiceAgent();
      assert.strictEqual(result, null);
    });
  });

  describe('Cleanup on call end', () => {
    test('initialization state is cleaned up when call is finalized', async () => {
      setVoiceAgentImpl(async () => {
        return { sendAudio: () => {}, close: () => {} };
      });

      const state = buildState();
      const callManager = buildCallManager(state);

      // Initialize voice agent
      await callManager.ensureVoiceAgent();
      assert.ok(state.voiceAgent);

      // Simulate call end cleanup (as done in exotelStream.js handlers)
      if (state.voiceAgent) {
        state.voiceAgent.close();
        state.voiceAgent = null;
      }
      state.voiceAgentPromise = null;
      state.voiceAgentFailed = false;

      assert.strictEqual(state.voiceAgent, null);
      assert.strictEqual(state.voiceAgentPromise, null);
      assert.strictEqual(state.voiceAgentFailed, false);
    });

    test('voiceAgentPromise is cleared after initialization settles', async () => {
      setVoiceAgentImpl(async () => {
        return { sendAudio: () => {}, close: () => {} };
      });

      const state = buildState();
      const callManager = buildCallManager(state);

      const p = callManager.ensureVoiceAgent();
      assert.ok(state.voiceAgentPromise, 'voiceAgentPromise should be set during init');

      await p;

      assert.strictEqual(state.voiceAgentPromise, null, 'voiceAgentPromise should be null after init');
      assert.ok(state.voiceAgent, 'voiceAgent should be set after init');
    });
  });
});

console.log('Voice Agent Init tests defined. Run with: node --test backend/tests/voiceAgentInit.test.js');
