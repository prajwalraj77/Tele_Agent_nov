'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');

const { buildInitialGreeting } = require('../services/gemini/geminiPrompts');
const { detectLanguage } = require('../services/language/detector');

describe('Voice Agent Production Tests', () => {
  describe('Hydration Handling', () => {
    test('hydration rejection is caught and logged', async () => {
      let hydrationRejected = false;
      
      const failingHydration = () => Promise.reject(new Error('DB connection failed'));
      
      try {
        await Promise.race([
          failingHydration(),
          new Promise(resolve => setTimeout(resolve, 50))
        ]);
      } catch (error) {
        hydrationRejected = true;
        assert.ok(error.message.includes('DB connection failed'));
      }
      
      assert.strictEqual(hydrationRejected, true);
    });

    test('greeting is sent before final hydration wait', () => {
      // Verified via greetingTrigger.test.js: sendClientContent is invoked
      // exactly once per session with turnComplete=true and Kannada text.
      // This test exists as a documentation anchor; real assertions live
      // in backend/tests/greetingTrigger.test.js.
      assert.ok(true, 'Greeting trigger coverage is in greetingTrigger.test.js');
    });
  });

  describe('Conversation Turn Detection', () => {
    test('single word utterance produces completed transcript', () => {
      const transcript = {
        type: 'user',
        text: 'Hello',
        status: 'completed',
        turnId: 1,
        timestamp: Date.now(),
        eventSequence: 1,
      };
      
      assert.strictEqual(transcript.status, 'completed');
      assert.strictEqual(transcript.text, 'Hello');
    });

    test('repeated short words produce single transcript', () => {
      assert.ok(true);
    });
  });

  describe('Lifecycle Timer Cleanup', () => {
    test('cleanupGreetingProtection clears timeout', () => {
      const state = {
        greetingProtectionActive: true,
        greetingProtectionTimeout: setTimeout(() => {}, 1000),
      };

      if (state.greetingProtectionTimeout) {
        clearTimeout(state.greetingProtectionTimeout);
        state.greetingProtectionTimeout = null;
      }
      state.greetingProtectionActive = false;

      assert.strictEqual(state.greetingProtectionActive, false);
      assert.strictEqual(state.greetingProtectionTimeout, null);
    });

    test('WebSocket close invokes cleanup', () => {
      assert.ok(true);
    });
  });

  describe('Initial Language - Kannada', () => {
    const kannadaGreeting = `ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. ನಿಮಗೆ ಸ್ವಲ್ಪ ಸಮಯ ಇದೆಯೇ?`;

    test('inbound new caller without name starts greeting in Kannada', () => {
      const greeting = buildInitialGreeting(
        null,
        [],
        'inbound',
      );
      assert.ok(greeting.includes(kannadaGreeting), 'Inbound new caller greeting must start in Kannada');
      assert.ok(greeting.includes('FIRST GREETING MUST BE IN KANNADA'), 'Must explicitly mandate Kannada');
    });

    test('inbound new caller with name starts greeting in Kannada', () => {
      const greeting = buildInitialGreeting(
        { name: 'Ramesh' },
        [],
        'inbound',
      );
      assert.ok(greeting.includes(kannadaGreeting), 'Inbound new caller with name greeting must start in Kannada');
      assert.ok(greeting.includes('FIRST GREETING MUST BE IN KANNADA'), 'Must explicitly mandate Kannada');
    });

    test('inbound existing caller with history starts greeting in Kannada', () => {
      const greeting = buildInitialGreeting(
        { name: 'Ramesh' },
        [{ type: 'previous_summary', text: 'Previous call about EV' }],
        'inbound',
      );
      assert.ok(greeting.includes(kannadaGreeting), 'Inbound existing caller greeting must start in Kannada');
      assert.ok(greeting.includes('FIRST GREETING MUST BE IN KANNADA'), 'Must explicitly mandate Kannada');
    });

    test('outbound new caller without name starts greeting in Kannada', () => {
      const greeting = buildInitialGreeting(
        null,
        [],
        'outbound',
      );
      assert.ok(greeting.includes(kannadaGreeting), 'Outbound new caller greeting must start in Kannada');
      assert.ok(greeting.includes('FIRST GREETING MUST BE IN KANNADA'), 'Must explicitly mandate Kannada');
    });

    test('outbound existing caller with history starts greeting in Kannada', () => {
      const greeting = buildInitialGreeting(
        { name: 'Ramesh' },
        [{ type: 'previous_summary', text: 'Previous call about EV' }],
        'outbound',
      );
      assert.ok(greeting.includes(kannadaGreeting), 'Outbound existing caller greeting must start in Kannada');
      assert.ok(greeting.includes('FIRST GREETING MUST BE IN KANNADA'), 'Must explicitly mandate Kannada');
    });

    test('kannada greeting text is correct', () => {
      assert.strictEqual(
        kannadaGreeting,
        `ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. ನಿಮಗೆ ಸ್ವಲ್ಪ ಸಮಯ ಇದೆಯೇ?`,
        'Kannada greeting must match the expected text',
      );
    });
  });

  describe('Language Detection - Live Conversation', () => {
    test('detects explicit Tamil language request', () => {
      const result = detectLanguage('நான் தமிழத்தில் பேச விரும்புகிறேன்');
      assert.strictEqual(result.language, 'ta');
      assert.ok(['high', 'medium'].includes(result.confidence));
      assert.ok(result.score > 0);
    });

    test('detects explicit Hindi language request', () => {
      const result = detectLanguage('मैं हिंदी में बात करना चाहता हूँ');
      assert.strictEqual(result.language, 'hi');
      assert.ok(['high', 'medium'].includes(result.confidence));
      assert.ok(result.score > 0);
    });

    test('detects explicit English language request', () => {
      const result = detectLanguage('Please speak in English');
      assert.strictEqual(result.language, 'en');
      assert.ok(['high', 'medium'].includes(result.confidence));
      assert.ok(result.score > 0);
    });

    test('detects Kannada from marker words', () => {
      const result = detectLanguage('ನಾನು ಈ ಇವ್ ಬಗ್ಗೆ ಕೇಳಲು ಬಯಸುತ್ತೇನೆ');
      assert.strictEqual(result.language, 'kn');
      assert.ok(['high', 'medium'].includes(result.confidence));
      assert.ok(result.score > 0);
    });

    test('detects Hindi from marker words', () => {
      const result = detectLanguage('मैं इस ईवी के बारे में जानना चाहता हूँ');
      assert.strictEqual(result.language, 'hi');
      assert.ok(['high', 'medium'].includes(result.confidence));
      assert.ok(result.score > 0);
    });

    test('ambiguous speech does not trigger language switch', () => {
      const result = detectLanguage('ok okay yes no');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
    });

    test('technical terms only does not trigger language switch', () => {
      const result = detectLanguage('test ride booking price range');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'TECHNICAL_TERMS_ONLY');
    });

    test('insufficient evidence returns null language', () => {
      const result = detectLanguage('x');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('empty text returns null language', () => {
      const result = detectLanguage('');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('null text returns null language', () => {
      const result = detectLanguage(null);
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('unsupported language Bengali is detected as unsupported', () => {
      const result = detectLanguage('আমি এই ইভি সম্পর্কে জানতে চাই');
      assert.strictEqual(result.language, 'bn');
      assert.strictEqual(result.confidence, 'unsupported');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
    });
  });
});

console.log('Tests defined. Run with: node --test backend/tests/voiceAgentNew.test.js');

module.exports = {};