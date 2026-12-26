'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const path = require('path');
const Module = require('module');

const backendDir = path.resolve(__dirname, '..');

function mockModuleWithSource(resolvedPath, sourceCode) {
  const m = new Module(resolvedPath, module);
  m.filename = resolvedPath;
  m.paths = Module._nodeModulePaths(path.dirname(resolvedPath));
  m._compile(sourceCode, resolvedPath);
  Module._cache[resolvedPath] = m;
  return m.exports;
}

// ====================================================================
// Capture config passed to createGeminiLiveSession
// ====================================================================

let capturedGeminiConfig = null;

mockModuleWithSource(
  path.join(backendDir, 'services', 'gemini', 'geminiLive.js'),
  `
let capturedConfig = null;
module.exports = {
  createGeminiLiveSession: async (config) => {
    capturedConfig = {
      voiceName: config.voiceName || 'Kore',
      speakingStyle: config.speakingStyle || 'professional',
      customSpeakingInstructions: config.customSpeakingInstructions || '',
    };
    global.__testCapturedGeminiConfig = capturedConfig;
    return {
      sendAudio: () => {},
      sendText: () => {},
      isOpen: () => true,
      close: () => {},
    };
  },
  get capturedConfig() { return capturedConfig; }
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'gemini', 'geminiPrompts.js'),
  `
module.exports = {
  buildInitialGreeting: () => 'Kannada greeting',
  buildSystemInstruction: () => 'TEJO EV SYSTEM INSTRUCTIONS',
  buildNoResponseReminderPrompt: () => 'Reminder',
};
`
);

mockModuleWithSource(
  path.join(backendDir, 'services', 'call', 'monitor.js'),
  `
module.exports = {
  callMonitor: {
    registerCall: () => {},
    customerTranscript: () => {},
    aiTranscript: () => {},
    callInterrupted: () => {},
    callResumed: () => {},
    aiResponseStarted: () => {},
    aiResponseCompleted: () => {},
    callCompleted: () => {},
    tokenUsage: () => {},
    getCall: () => null,
  },
};
`
);

// Mock Settings model
let mockSettingsData = null;

mockModuleWithSource(
  path.join(backendDir, 'models', 'Settings.js'),
  `
module.exports = {
  findOne: async () => {
    const data = global.__testSettingsData;
    if (data) {
      return {
        toObject: () => ({ ...data }),
        ...data,
      };
    }
    return null;
  },
};
`
);

function setMockSettings(data) {
  global.__testSettingsData = data;
}

function resetCapture() {
  global.__testCapturedGeminiConfig = null;
}

function getCapturedConfig() {
  return global.__testCapturedGeminiConfig;
}

// Clear voiceAgent cache and re-require
const voiceAgentPath = path.join(backendDir, 'agent', 'voiceAgent.js');
delete require.cache[voiceAgentPath];

const { createVoiceAgent } = require(voiceAgentPath);

describe('Settings Reach Gemini Live Session Config', () => {
  test('default settings (no saved config) use Kore voice', async () => {
    resetCapture();
    setMockSettings(null);

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_TEST',
      onAudio: () => {},
      onTranscript: () => {},
      onInterrupted: () => {},
      onResponseStart: () => {},
      onResponseComplete: () => {},
      onEndCall: () => {},
      onError: () => {},
      onClose: () => {},
    });

    const config = getCapturedConfig();
    assert.ok(config, 'Gemini Live config should be captured');
    assert.strictEqual(
      config.voiceName,
      'Kore',
      'Default voice should be Kore',
    );
    assert.strictEqual(
      config.speakingStyle,
      'professional',
      'Default speaking style should be professional',
    );
    assert.strictEqual(
      config.customSpeakingInstructions,
      '',
      'Default custom instructions should be empty',
    );
  });

  test('saved voice name is passed to Gemini Live speechConfig', async () => {
    resetCapture();
    setMockSettings({
      voiceName: 'Aoede',
      voiceGender: 'female',
      speakingStyle: 'calm',
      customSpeakingInstructions: 'Speak gently',
    });

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_TEST',
      onAudio: () => {},
      onTranscript: () => {},
      onInterrupted: () => {},
      onResponseStart: () => {},
      onResponseComplete: () => {},
      onEndCall: () => {},
      onError: () => {},
      onClose: () => {},
    });

    const config = getCapturedConfig();
    assert.ok(config);
    assert.strictEqual(config.voiceName, 'Aoede');
    assert.strictEqual(config.speakingStyle, 'calm');
    assert.strictEqual(
      config.customSpeakingInstructions,
      'Speak gently',
    );
  });

  test('speaking style and custom instructions are passed through', async () => {
    resetCapture();
    setMockSettings({
      voiceName: 'Kore',
      voiceGender: 'all',
      speakingStyle: 'energetic',
      customSpeakingInstructions: 'Be enthusiastic',
    });

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_TEST',
      onAudio: () => {},
      onTranscript: () => {},
      onInterrupted: () => {},
      onResponseStart: () => {},
      onResponseComplete: () => {},
      onEndCall: () => {},
      onError: () => {},
      onClose: () => {},
    });

    const config = getCapturedConfig();
    assert.ok(config);
    assert.strictEqual(config.speakingStyle, 'energetic');
    assert.strictEqual(
      config.customSpeakingInstructions,
      'Be enthusiastic',
    );
  });

  test('changing settings affects new sessions', async () => {
    // First session with original settings
    resetCapture();
    setMockSettings({ voiceName: 'Kore', voiceGender: 'all', speakingStyle: 'professional', customSpeakingInstructions: '' });

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_1',
      onAudio: () => {}, onTranscript: () => {}, onInterrupted: () => {},
      onResponseStart: () => {}, onResponseComplete: () => {},
      onEndCall: () => {}, onError: () => {}, onClose: () => {},
    });

    const config1 = getCapturedConfig();
    assert.strictEqual(config1.voiceName, 'Kore');

    // Second session with updated settings - should reflect new settings
    resetCapture();
    setMockSettings({ voiceName: 'Zephyr', voiceGender: 'female', speakingStyle: 'energetic', customSpeakingInstructions: 'New instructions' });

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_2',
      onAudio: () => {}, onTranscript: () => {}, onInterrupted: () => {},
      onResponseStart: () => {}, onResponseComplete: () => {},
      onEndCall: () => {}, onError: () => {}, onClose: () => {},
    });

    const config2 = getCapturedConfig();
    assert.strictEqual(config2.voiceName, 'Zephyr');
    assert.strictEqual(config2.speakingStyle, 'energetic');
    assert.strictEqual(config2.customSpeakingInstructions, 'New instructions');
  });

  test('Settings.findOne is called to load voice configuration', async () => {
    resetCapture();
    setMockSettings({ voiceName: 'Puck', voiceGender: 'male', speakingStyle: 'friendly', customSpeakingInstructions: '' });

    await createVoiceAgent({
      customerExists: false,
      customerName: null,
      firstName: null,
      previousSummary: null,
      direction: 'inbound',
      callId: 'CALL_TEST',
      onAudio: () => {}, onTranscript: () => {}, onInterrupted: () => {},
      onResponseStart: () => {}, onResponseComplete: () => {},
      onEndCall: () => {}, onError: () => {}, onClose: () => {},
    });

    const config = getCapturedConfig();
    assert.strictEqual(config.voiceName, 'Puck');
    assert.strictEqual(config.speakingStyle, 'friendly');
  });
});

console.log('Gemini Live settings tests defined. Run with: node --test backend/tests/geminiSettings.test.js');
