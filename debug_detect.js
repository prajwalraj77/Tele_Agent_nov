const { detectLanguage, detectExplicitRequest, isAmbiguous, isTechnicalTermsOnly, SCRIPT_RANGES } = require('./backend/services/language/detector');

const text = 'ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು';
console.log('Input:', text);

const clean = text.trim();
console.log('Clean:', clean, 'length:', clean.length);

// Check explicit
const { detectExplicitRequest, isAmbiguous, isTechnicalTermsOnly } = require('./backend/services/language/detector');

const explicit = detectExplicitRequest('ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು');
console.log('Explicit:', explicit);

const ambiguous = isAmbiguous('ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು');
console.log('Is ambiguous:', ambiguous);

const technical = isTechnicalTermsOnly('ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು');
console.log('Is technical:', technical);

// Script scores
const { SCRIPT_RANGES } = require('./backend/services/language/detector');
const scriptScores = {};
for (const char of 'ನಾನು E4 Pro ಬಗ್ಗೆ ಮಾಹಿತಿ ಬೇಕು') {
  const code = char.charCodeAt(0);
  for (const [lang, [start, end]] of Object.entries(SCRIPT_RANGES)) {
    if (code >= start && code <= end) {
      console.log('Char:', char, 'code:', code, 'lang:', lang);
    }
  }
}