'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const Module = require('module');
const path = require('path');

// ------------------------------------------------------------------
// Mock ../services/call/callFinalizer's finalizeCall
// ------------------------------------------------------------------

function buildMockCallFinalizerSource() {
  return `
async function finalizeCall({ callId, phoneNumber, conversation = [], reason = 'stop', callOutcome = null } = {}) {
  return {
    callId,
    phoneNumber,
    summaryStatus: 'completed',
    callOutcome,
    reason,
    conversationLength: conversation.length,
  };
}

module.exports = { finalizeCall };
`;
}

const callFinalizerRequirePath = require.resolve('../services/call/callFinalizer');
const mockCallFinalizerModule = new Module(callFinalizerRequirePath, module);
mockCallFinalizerModule.filename = callFinalizerRequirePath;
mockCallFinalizerModule.paths = Module._nodeModulePaths(path.dirname(callFinalizerRequirePath));
mockCallFinalizerModule._compile(buildMockCallFinalizerSource(), callFinalizerRequirePath);
Module._cache[callFinalizerRequirePath] = mockCallFinalizerModule;

// Mock ../services/call/monitor's callMonitor to avoid DB-dependent callCompleted
function buildMockMonitorSource() {
  return `
const callMonitor = {
  registerCall: () => {},
  callCompleted: () => {},
  callInterrupted: () => {},
  callResumed: () => {},
  customerTranscript: () => {},
  aiTranscript: () => {},
  tokenUsage: () => {},
  getCall: () => null,
};

module.exports = { callMonitor };
`;
}

const monitorRequirePath = require.resolve('../services/call/monitor');
const mockMonitorModule = new Module(monitorRequirePath, module);
mockMonitorModule.filename = monitorRequirePath;
mockMonitorModule.paths = Module._nodeModulePaths(path.dirname(monitorRequirePath));
mockMonitorModule._compile(buildMockMonitorSource(), monitorRequirePath);
Module._cache[monitorRequirePath] = mockMonitorModule;

// ------------------------------------------------------------------
// Now require exotelCall (it will use the mocked callFinalizer and monitor)
// ------------------------------------------------------------------

const { createExotelCallManager } = require('../transports/exotel/exotelCall');

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------

describe('finalizeCurrentCall - voice agent close', () => {
  test('finalizeCurrentCall closes voice agent before finalization', async () => {
    let voiceAgentCloseCalled = false;
    const mockVoiceAgent = {
      close: () => {
        voiceAgentCloseCalled = true;
      },
    };

    const state = {
      callSid: 'test-call-sid',
      callContext: {
        callId: 'CALL_TEST',
        customerExists: false,
        customerName: null,
        firstName: null,
        previousSummary: null,
        phoneNumber: '+919999999999',
      },
      internalCallId: 'CALL_TEST',
      callFinalized: false,
      finalizingCall: false,
      callClosureRequested: false,
      voiceAgent: mockVoiceAgent,
      voiceAgentPromise: null,
      voiceAgentFailed: false,
      pendingCustomerAudio: [],
      conversation: [],
      callStartedAt: Date.now(),
    };

    const callManager = createExotelCallManager({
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
    });

    const result = await callManager.finalizeCurrentCall('stop');

    assert.strictEqual(voiceAgentCloseCalled, true, 'voiceAgent.close() should be called during finalization');
    assert.strictEqual(state.voiceAgent, null, 'state.voiceAgent should be set to null after close');
    assert.strictEqual(state.callFinalized, true, 'callFinalized should be true after finalization');
    assert.strictEqual(result.summaryStatus, 'completed', 'finalizeCall result should be returned');
  });

  test('repeated finalization does not duplicate voice agent close', async () => {
    let voiceAgentCloseCallCount = 0;
    const mockVoiceAgent = {
      close: () => {
        voiceAgentCloseCallCount++;
      },
    };

    const state = {
      callSid: 'test-call-sid-2',
      callContext: {
        callId: 'CALL_TEST_2',
        customerExists: false,
        customerName: null,
        firstName: null,
        previousSummary: null,
        phoneNumber: '+919999999998',
      },
      internalCallId: 'CALL_TEST_2',
      callFinalized: false,
      finalizingCall: false,
      callClosureRequested: false,
      voiceAgent: mockVoiceAgent,
      voiceAgentPromise: null,
      voiceAgentFailed: false,
      pendingCustomerAudio: [],
      conversation: [],
      callStartedAt: Date.now(),
    };

    const callManager = createExotelCallManager({
      state,
      url: new URL('http://localhost/test?callSid=test-call-sid-2'),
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
    });

    // First finalization
    await callManager.finalizeCurrentCall('stop');
    assert.strictEqual(voiceAgentCloseCallCount, 1, 'voiceAgent.close() called once on first finalization');
    assert.strictEqual(state.callFinalized, true);

    // Second finalization - should be idempotent, no additional close
    await callManager.finalizeCurrentCall('stop');
    assert.strictEqual(voiceAgentCloseCallCount, 1, 'voiceAgent.close() not called again on repeated finalization');
    assert.strictEqual(state.callFinalized, true);
  });

  test('finalizeCurrentCall with no voiceAgent does not throw', async () => {
    const state = {
      callSid: 'test-call-sid-3',
      callContext: {
        callId: 'CALL_TEST_3',
        customerExists: false,
        customerName: null,
        firstName: null,
        previousSummary: null,
        phoneNumber: '+919999999997',
      },
      internalCallId: 'CALL_TEST_3',
      callFinalized: false,
      finalizingCall: false,
      callClosureRequested: false,
      voiceAgent: null,
      voiceAgentPromise: null,
      voiceAgentFailed: false,
      pendingCustomerAudio: [],
      conversation: [],
      callStartedAt: Date.now(),
    };

    const callManager = createExotelCallManager({
      state,
      url: new URL('http://localhost/test?callSid=test-call-sid-3'),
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
    });

    const result = await callManager.finalizeCurrentCall('stop');
    assert.strictEqual(state.callFinalized, true);
    assert.strictEqual(result.summaryStatus, 'completed');
  });
});

console.log('finalizeCurrentCall voice agent close tests defined.');
