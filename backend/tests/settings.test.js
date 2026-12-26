'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const path = require('path');
const Module = require('module');

const backendDir = path.resolve(__dirname, '..');

// ====================================================================
// Mock Settings model using mutable store
// ====================================================================

let settingsStoreData = null;

function mockModuleWithSource(resolvedPath, sourceCode) {
  const m = new Module(resolvedPath, module);
  m.filename = resolvedPath;
  m.paths = Module._nodeModulePaths(path.dirname(resolvedPath));
  m._compile(sourceCode, resolvedPath);
  Module._cache[resolvedPath] = m;
  return m.exports;
}

mockModuleWithSource(
  path.join(backendDir, 'models', 'Settings.js'),
  `
const settingsData = global.__testSettingsData || null;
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
  findOneAndUpdate: async (filter, update, options) => {
    const data = {
      _id: 'settings_1',
      voiceName: update.voiceName,
      voiceGender: update.voiceGender,
      speakingStyle: update.speakingStyle,
      customSpeakingInstructions: update.customSpeakingInstructions,
    };
    global.__testSettingsData = data;
    return {
      toObject: () => ({ ...data }),
      ...data,
    };
  },
};
`
);

function setSettingsData(data) {
  global.__testSettingsData = data;
}

function resetSettingsStore() {
  global.__testSettingsData = null;
}

// Clear cache for settingsController so we get fresh module
const settingsControllerPath = path.join(
  backendDir,
  'controllers',
  'settingsController.js',
);
delete require.cache[settingsControllerPath];

const { getSettings, updateSettings, getAvailableVoices } = require(
  settingsControllerPath,
);

function mockReq(body = {}, query = {}) {
  return { body, query };
}

function mockRes() {
  let statusCode = 200;
  let jsonBody = null;
  return {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      jsonBody = body;
      return this;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return jsonBody;
    },
  };
}

describe('AI Configuration - Settings Persistence & Validation', () => {
  describe('GET settings', () => {
    test('returns saved settings from the store', async () => {
      resetSettingsStore();
      setSettingsData({
        voiceName: 'Kore',
        voiceGender: 'female',
        speakingStyle: 'friendly',
        customSpeakingInstructions: 'Speak slowly',
      });

      const req = mockReq();
      const res = mockRes();

      await getSettings(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.settings.voiceName, 'Kore');
      assert.strictEqual(res.body.settings.voiceGender, 'female');
      assert.strictEqual(res.body.settings.speakingStyle, 'friendly');
      assert.strictEqual(
        res.body.settings.customSpeakingInstructions,
        'Speak slowly',
      );
    });

    test('returns defaults when no settings exist', async () => {
      resetSettingsStore();
      setSettingsData(null);

      const req = mockReq();
      const res = mockRes();

      await getSettings(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      // Default voice name should now be "Kore" (a valid voice)
      assert.strictEqual(res.body.settings.voiceName, 'Kore');
      assert.strictEqual(res.body.settings.voiceGender, 'all');
      assert.strictEqual(res.body.settings.speakingStyle, 'professional');
      assert.strictEqual(res.body.settings.customSpeakingInstructions, '');
    });

    test('includes availableVoices and validSpeakingStyles in response', async () => {
      resetSettingsStore();
      setSettingsData({ voiceName: 'Kore', voiceGender: 'all', speakingStyle: 'professional', customSpeakingInstructions: '' });

      const req = mockReq();
      const res = mockRes();

      await getSettings(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.ok(Array.isArray(res.body.settings.availableVoices));
      assert.ok(res.body.settings.availableVoices.length > 0);
      assert.ok(Array.isArray(res.body.settings.validSpeakingStyles));
      assert.ok(res.body.settings.validSpeakingStyles.includes('professional'));
      assert.ok(res.body.settings.validSpeakingStyles.includes('friendly'));
      assert.ok(res.body.settings.validSpeakingStyles.includes('calm'));
      assert.ok(res.body.settings.validSpeakingStyles.includes('energetic'));
      assert.ok(res.body.settings.validSpeakingStyles.includes('conversational'));
    });

    test('does not expose Gemini API key or sensitive config', async () => {
      resetSettingsStore();
      setSettingsData({ voiceName: 'Kore', voiceGender: 'all', speakingStyle: 'professional', customSpeakingInstructions: '' });

      const req = mockReq();
      const res = mockRes();

      await getSettings(req, res);

      const responseString = JSON.stringify(res.body);
      assert.ok(!responseString.includes('GEMINI_API_KEY'), 'API key should not be exposed');
      assert.ok(!responseString.includes('apiKey'), 'apiKey should not be exposed');
      assert.ok(!responseString.includes('GOOGLE'), 'Google config should not be exposed');
    });
  });

  describe('PUT settings - validation', () => {
    test('saves valid settings successfully', async () => {
      resetSettingsStore();

      const req = mockReq({
        voiceName: 'Aoede',
        voiceGender: 'female',
        speakingStyle: 'calm',
        customSpeakingInstructions: 'Speak with a gentle tone',
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.settings.voiceName, 'Aoede');
      assert.strictEqual(res.body.settings.voiceGender, 'female');
      assert.strictEqual(res.body.settings.speakingStyle, 'calm');
      assert.strictEqual(
        res.body.settings.customSpeakingInstructions,
        'Speak with a gentle tone',
      );
    });

    test('rejects invalid voice name', async () => {
      resetSettingsStore();

      const req = mockReq({
        voiceName: 'InvalidVoice',
        voiceGender: 'all',
        speakingStyle: 'professional',
        customSpeakingInstructions: '',
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
      assert.strictEqual(res.body.message, 'Invalid voice name');
    });

    test('rejects invalid voice gender', async () => {
      resetSettingsStore();

      const req = mockReq({
        voiceName: 'Kore',
        voiceGender: 'other',
        speakingStyle: 'professional',
        customSpeakingInstructions: '',
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
      assert.strictEqual(res.body.message, 'Invalid voice gender');
    });

    test('rejects invalid speaking style', async () => {
      resetSettingsStore();

      const req = mockReq({
        voiceName: 'Kore',
        voiceGender: 'all',
        speakingStyle: 'robotic',
        customSpeakingInstructions: '',
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
      assert.strictEqual(res.body.message, 'Invalid speaking style');
    });

    test('rejects custom instructions over 2000 characters', async () => {
      resetSettingsStore();

      const longInstructions = 'A'.repeat(2001);
      const req = mockReq({
        voiceName: 'Kore',
        voiceGender: 'all',
        speakingStyle: 'professional',
        customSpeakingInstructions: longInstructions,
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
      assert.ok(res.body.message.includes('2000'));
    });

    test('accepts custom instructions exactly 2000 characters', async () => {
      resetSettingsStore();

      const exactInstructions = 'B'.repeat(2000);
      const req = mockReq({
        voiceName: 'Kore',
        voiceGender: 'all',
        speakingStyle: 'professional',
        customSpeakingInstructions: exactInstructions,
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
    });

    test('validates voice name against actual supported voice list', async () => {
      resetSettingsStore();

      // "Sadachbia" was the old invalid default - should be rejected
      const req = mockReq({
        voiceName: 'Sadachbia',
        voiceGender: 'all',
        speakingStyle: 'professional',
        customSpeakingInstructions: '',
      });
      const res = mockRes();

      await updateSettings(req, res);

      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
      assert.strictEqual(res.body.message, 'Invalid voice name');
    });

    test('accepts all voices from VALID_VOICES list', async () => {
      resetSettingsStore();

      const validVoices = [
        'Kore', 'Aoede', 'Zephyr', 'Charon', 'Puck', 'Fenrir',
        'Enceladus', 'Iapetus', 'Umbriel', 'Algenib', 'Rasalgethi',
        'Laomedeia', 'Achernar', 'Algieba', 'Despina', 'Erinome', 'Sulafat',
      ];

      for (const voiceName of validVoices) {
        const req = mockReq({
          voiceName,
          voiceGender: 'all',
          speakingStyle: 'professional',
          customSpeakingInstructions: '',
        });
        const res = mockRes();

        await updateSettings(req, res);
        assert.strictEqual(
          res.statusCode,
          200,
          `Voice ${voiceName} should be valid`,
        );
      }
    });
  });

  describe('GET available voices', () => {
    test('returns all voices when no gender filter', async () => {
      const req = mockReq({}, {});
      const res = mockRes();

      await getAvailableVoices(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.ok(Array.isArray(res.body.voices));
      assert.ok(res.body.voices.length > 0);
      assert.ok(Array.isArray(res.body.validSpeakingStyles));
    });

    test('filters voices by gender', async () => {
      const req = mockReq({}, { gender: 'female' });
      const res = mockRes();

      await getAvailableVoices(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      for (const voice of res.body.voices) {
        assert.strictEqual(voice.gender, 'female');
      }
    });

    test('filters voices by male gender', async () => {
      const req = mockReq({}, { gender: 'male' });
      const res = mockRes();

      await getAvailableVoices(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      for (const voice of res.body.voices) {
        assert.strictEqual(voice.gender, 'male');
      }
    });

    test('returns all voices when gender is "all"', async () => {
      const req = mockReq({}, { gender: 'all' });
      const res = mockRes();

      await getAvailableVoices(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.ok(res.body.voices.length > 0);
    });

    test('gender filtering does not modify original voice list', async () => {
      const reqAll = mockReq({}, { gender: 'all' });
      const resAll = mockRes();
      await getAvailableVoices(reqAll, resAll);
      const allCount = resAll.body.voices.length;

      const reqFemale = mockReq({}, { gender: 'female' });
      const resFemale = mockRes();
      await getAvailableVoices(reqFemale, resFemale);

      // Call all again - should still return full list
      const reqAll2 = mockReq({}, { gender: 'all' });
      const resAll2 = mockRes();
      await getAvailableVoices(reqAll2, resAll2);

      assert.strictEqual(resAll2.body.voices.length, allCount);
    });
  });
});

console.log('Settings tests defined. Run with: node --test backend/tests/settings.test.js');
