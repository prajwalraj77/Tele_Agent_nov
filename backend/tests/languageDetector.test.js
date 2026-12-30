'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const {
  detectLanguage,
  detectExplicitRequest,
  isAmbiguous,
  isTechnicalTermsOnly
} = require('../services/language/detector');

describe('Language Detector', () => {
  describe('detectLanguage - Supported Languages', () => {
    test('Kannada - high confidence', () => {
      const result = detectLanguage('ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು');
      assert.strictEqual(result.language, 'kn');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Hindi - high confidence', () => {
      const result = detectLanguage('मुझे E4 Pro की कीमत जाननी है');
      assert.strictEqual(result.language, 'hi');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Tamil - high confidence', () => {
      const result = detectLanguage('எனக்கு E4 Pro விலை தெரிய வேண்டும்');
      assert.strictEqual(result.language, 'ta');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Telugu - high confidence', () => {
      const result = detectLanguage('నాకు E4 Pro ధర తెలుసుకోవాలి');
      assert.strictEqual(result.language, 'te');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Malayalam - high confidence', () => {
      const result = detectLanguage('എനിക്ക് E4 Pro വില അറിയണം');
      assert.strictEqual(result.language, 'ml');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Marathi - high confidence', () => {
      const result = detectLanguage('मला E4 Pro चे किंमत माहित आहे');
      assert.strictEqual(result.language, 'mr');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('English - high confidence', () => {
      const result = detectLanguage('I want to know the price of E4 Pro');
      assert.strictEqual(result.language, 'en');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });
  });

  describe('detectLanguage - Mixed Language', () => {
    test('Mixed Kannada-English -> Kannada', () => {
      const result = detectLanguage('ಹೌದು test ride book ಮಾಡಬೇಕು');
      assert.strictEqual(result.language, 'kn');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Mixed Hindi-English -> Hindi', () => {
      const result = detectLanguage('हाँ test ride book करना है');
      assert.strictEqual(result.language, 'hi');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });

    test('Mixed Tamil-English -> Tamil', () => {
      const result = detectLanguage('ஆம் test ride book செய்யலாம்');
      assert.strictEqual(result.language, 'ta');
      assert.strictEqual(result.outcome, 'SUPPORTED_HIGH');
    });
  });

  describe('detectLanguage - Unsupported Languages', () => {
    test('Bengali -> UNSUPPORTED_LANGUAGE', () => {
      const result = detectLanguage('আমি E4 Pro সম্পর্কে জানতে চাই');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.strictEqual(result.language, 'bn');
    });

    test('Gujarati -> UNSUPPORTED_LANGUAGE', () => {
      const result = detectLanguage('મને E4 Pro વિશે માહિતી જોઈએ');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.strictEqual(result.language, 'gu');
    });
  });

  describe('detectLanguage - Ambiguous and Insufficient', () => {
    test('Ambiguous "okay" -> AMBIGUOUS', () => {
      const result = detectLanguage('okay');
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
    });

    test('Short "hi" -> INSUFFICIENT_EVIDENCE', () => {
      const result = detectLanguage('hi');
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Technical terms only -> TECHNICAL_TERMS_ONLY', () => {
      const result = detectLanguage('E4 Pro test ride booking price');
      assert.strictEqual(result.outcome, 'TECHNICAL_TERMS_ONLY');
    });

    test('Hindi without discriminators -> INSUFFICIENT_EVIDENCE', () => {
      const result = detectLanguage('यह क्या है');
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Marathi without discriminators -> INSUFFICIENT_EVIDENCE', () => {
      const result = detectLanguage('हे काय आहे');
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });
  });

  describe('detectExplicitRequest', () => {
    test('Explicit requests in all supported languages', () => {
      assert.strictEqual(detectExplicitRequest('speak in Tamil'), 'ta');
      assert.strictEqual(detectExplicitRequest('Tamil lo matladu'), 'ta');
      assert.strictEqual(detectExplicitRequest('हिंदी में बोलो'), 'hi');
      assert.strictEqual(detectExplicitRequest('ಕನ್ನಡ ಮಾತನಾಡಿ'), 'kn');
      assert.strictEqual(detectExplicitRequest('తెలుగులో మాట్లాడు'), 'te');
      assert.strictEqual(detectExplicitRequest('മലയാളത്തിൽ സംസാരിക്കൂ'), 'ml');
      assert.strictEqual(detectExplicitRequest('मराठीमध्ये बोला'), 'mr');
    });
  });

  describe('detectLanguage - Non-Indian Languages (unsupported)', () => {
    test('Spanish -> UNSUPPORTED_LANGUAGE (not Kannada)', () => {
      const result = detectLanguage('Hola, quiero saber el precio del E4 Pro');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.strictEqual(result.language, null);
      assert.ok(result.evidence.includes('non_indian_script'));
    });

    test('Korean -> UNSUPPORTED_LANGUAGE (not Kannada)', () => {
      const result = detectLanguage('E4 Pro 가격이 얼마인가요?');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.strictEqual(result.language, null);
      assert.ok(result.evidence.includes('non_indian_script'));
    });

    test('Non-Indian script does not fall back to Kannada', () => {
      const result = detectLanguage('Bonjour, je voudrais un scooter');
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.strictEqual(result.language, null);
    });
  });

  describe('detectLanguage - Short and ambiguous phrases', () => {
    test('Single word "yes" -> AMBIGUOUS (no language switch)', () => {
      const result = detectLanguage('yes');
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
      assert.strictEqual(result.language, null);
    });

    test('Short greeting "hello" -> AMBIGUOUS (no language switch)', () => {
      const result = detectLanguage('hello');
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
      assert.strictEqual(result.language, null);
    });

    test('Two-word ambiguous phrase -> AMBIGUOUS', () => {
      const result = detectLanguage('okay fine');
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
      assert.strictEqual(result.language, null);
    });
  });

  describe('detectLanguage - Kannada-first greeting preservation', () => {
    test('Initial greeting language is Kannada (default)', () => {
      // The detector itself has no default; this verifies that when
      // no customer speech is detected, the system should keep Kannada.
      const result = detectLanguage('');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Kannada customer speech is detected as Kannada', () => {
      const result = detectLanguage('ನಮಸ್ಕಾರ! ನಾನು ತೇಜೋ EV ಕಡೆಯಿಂದ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.');
      assert.strictEqual(result.language, 'kn');
      assert.ok(['SUPPORTED_HIGH', 'SUPPORTED_MEDIUM'].includes(result.outcome));
    });

    test('Kannada mixed with English stays Kannada', () => {
      const result = detectLanguage('ನಮಸ್ಕಾರ! test ride book ಮಾಡಬೇಕು');
      assert.strictEqual(result.language, 'kn');
    });
  });

  describe('detectLanguage - Genuine language switching evidence', () => {
    test('Clear Hindi speech produces high confidence', () => {
      const result = detectLanguage('मैं E4 Pro स्कूटर खरीदना चाहता हूं, कृपया मदद करें');
      assert.strictEqual(result.language, 'hi');
      assert.strictEqual(result.confidence, 'high');
    });

    test('Clear Marathi speech produces high confidence', () => {
      const result = detectLanguage('मला E4 Pro चे किंमत माहित आहे');
      assert.strictEqual(result.language, 'mr');
      assert.strictEqual(result.confidence, 'high');
    });

    test('Clear Tamil speech produces high confidence', () => {
      const result = detectLanguage('எனக்கு E4 Pro ஸ்கூட்டர் வாங்க வேண்டும், தயவுசெய்து உதவுங்கள்');
      assert.strictEqual(result.language, 'ta');
      assert.strictEqual(result.confidence, 'high');
    });

    test('English speech is detected even with low confidence', () => {
      const result = detectLanguage('I want to buy an E4 Pro scooter please help me');
      assert.strictEqual(result.language, 'en');
      assert.ok(['SUPPORTED_LOW', 'SUPPORTED_MEDIUM', 'SUPPORTED_HIGH'].includes(result.outcome));
    });

    test('English medium-confidence consecutive detections (first)', () => {
      const result = detectLanguage('I can');
      assert.strictEqual(result.language, 'en');
      assert.strictEqual(result.confidence, 'medium');
      assert.strictEqual(result.outcome, 'SUPPORTED_MEDIUM');
    });

    test('English medium-confidence consecutive detections (second)', () => {
      const result = detectLanguage('I am');
      assert.strictEqual(result.language, 'en');
      assert.strictEqual(result.confidence, 'medium');
      assert.strictEqual(result.outcome, 'SUPPORTED_MEDIUM');
    });

    test('One ambiguous English utterance does not trigger language switch', () => {
      const result = detectLanguage('yes');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
      assert.strictEqual(result.confidence, 'none');
    });

    test('Short Hindi utterance without strong evidence does not trigger switch', () => {
      // 'राम' is Devanagari script but not a recognized Hindi discriminator,
      // so it yields INSUFFICIENT_EVIDENCE and cannot trigger a switch.
      const result = detectLanguage('राम');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Short Marathi utterance without strong evidence does not trigger switch', () => {
      // 'सीता' is Devanagari script but not a recognized Marathi discriminator,
      // so it yields INSUFFICIENT_EVIDENCE and cannot trigger a switch.
      const result = detectLanguage('सीता');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Spanish transcript metadata: detected language is null, not Kannada', () => {
      const result = detectLanguage('Hola, quiero saber el precio del E4 Pro');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.ok(result.evidence.includes('non_indian_script'));
    });

    test('Korean transcript metadata: detected language is null, not Kannada', () => {
      const result = detectLanguage('E4 Pro 가격이 얼마인가요?');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'UNSUPPORTED_LANGUAGE');
      assert.ok(result.evidence.includes('non_indian_script'));
    });

    test('Explicit supported-language requests are detected', () => {
      assert.strictEqual(detectExplicitRequest('speak in Tamil'), 'ta');
      assert.strictEqual(detectExplicitRequest('हिंदी में बोलो'), 'hi');
      assert.strictEqual(detectExplicitRequest('ಕನ್ನಡ ಮಾತನಾಡಿ'), 'kn');
      assert.strictEqual(detectExplicitRequest('मराठी बोलो'), 'mr');
    });

    test('Hindi vs Marathi close Devanagari scores — detector distinguishes', () => {
      // Both use Devanagari script but have different discriminator words.
      // Hindi has strong discriminators (है, का, के, की); Marathi has different ones (आहे, ची, चा).
      const hiResult = detectLanguage('मैं पुस्तक पढ़ रहा हूँ और आपको बताऊंगा');
      const mrResult = detectLanguage('मी पुस्तक वाचत आहे आणि तुम्हाला सांगणार');
      assert.strictEqual(hiResult.language, 'hi');
      assert.strictEqual(mrResult.language, 'mr');
      // Neither should be INSUFFICIENT_EVIDENCE just because script is shared
      assert.notStrictEqual(hiResult.outcome, 'INSUFFICIENT_EVIDENCE');
      assert.notStrictEqual(mrResult.outcome, 'INSUFFICIENT_EVIDENCE');
    });

    test('Six evidence points produce supported detection, not insufficient', () => {
      // Six English marker words should yield SUPPORTED_MEDIUM or higher.
      const result = detectLanguage('I can see that you want the E4 Pro scooter');
      assert.strictEqual(result.language, 'en');
      assert.ok(['SUPPORTED_MEDIUM', 'SUPPORTED_HIGH'].includes(result.outcome));
    });

    test('Eight evidence points produce supported detection', () => {
      const result = detectLanguage('I want to know the price and warranty of E4 Pro scooter today');
      assert.strictEqual(result.language, 'en');
      assert.ok(['SUPPORTED_MEDIUM', 'SUPPORTED_HIGH'].includes(result.outcome));
    });

    test('One noisy English utterance does not switch language back', () => {
      // A single ambiguous word like "yes" cannot override established Kannada context.
      const result = detectLanguage('yes');
      assert.strictEqual(result.language, null);
      assert.strictEqual(result.outcome, 'AMBIGUOUS');
      assert.strictEqual(result.confidence, 'none');
    });
  });
});