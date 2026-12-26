const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/language/detector.js';

const fileContent = fs.readFileSync(filePath, 'utf8');

console.log(`File size: ${fileContent.length} bytes`);

// Count braces
let openBraces = 0, closeBraces = 0;
for (const char of fileContent) {
  if (char === '{') openBraces++;
  if (char === '}') closeBraces++;
}

console.log(`Open braces: ${openBraces}, Close braces: ${closeBraces}, Balance: ${openBraces - closeBraces}`);

// Check if module.exports already exists
const hasModuleExports = fileContent.includes('module.exports = {');
console.log('Has module.exports:', hasModuleExports);

// Verify all exported identifiers are declared
const requiredExports = [
  'detectLanguage', 'detectExplicitRequest', 'isAmbiguous', 'isTechnicalTermsOnly',
  'MARKERS', 'HI_DISCRIMINATORS', 'MR_DISCRIMINATORS',
  'TECHNICAL_STOPLIST', 'AMBIGUOUS_STOPLIST', 'LANGUAGE_KEYWORDS',
  'SPEECH_KEYWORDS', 'SCRIPT_RANGES', 'SUPPORTED_LANGUAGES', 'UNSUPPORTED_SCRIPTS'
];

const missing = [];
for (const id of requiredExports) {
  // Check if identifier is declared (function declaration or const/let/var)
  const declRegex = new RegExp(`(?:function\\s+|const\\s+|let\\s+|var\\s+)${id}\\b`);
  if (!declRegex.test(fileContent) && !fileContent.includes(`${id}:`)) {
    missing.push(id);
  }
}

if (missing.length > 0) {
  console.error('Missing identifiers:', missing);
  process.exit(1);
}

console.log('All required identifiers declared:', requiredExports.length);

// Check if module.exports already exists and is complete
const hasModuleExportsBlock = fileContent.includes('module.exports = {');
const endsWithExports = fileContent.trim().endsWith('};');

console.log('Has module.exports block:', hasModuleExports);
console.log('File ends with };:', fileContent.trim().endsWith('};'));

// If module.exports is incomplete or missing, append it
if (!fileContent.trim().endsWith('};')) {
  // Remove any trailing incomplete module.exports
  let fixedContent = fileContent.trim();
  if (!fixedContent.endsWith('};')) {
    fixedContent = fileContent.trim() + '\n\n// Export all functions\nmodule.exports = {\n  detectLanguage,\n  detectExplicitRequest,\n  isAmbiguous,\n  isTechnicalTermsOnly,\n  // Export constants for testing\n  MARKERS,\n  HI_DISCRIMINATORS,\n  MR_DISCRIMINATORS,\n  TECHNICAL_STOPLIST,\n  AMBIGUOUS_STOPLIST,\n  LANGUAGE_KEYWORDS,\n  SPEECH_KEYWORDS,\n  SCRIPT_RANGES,\n  SUPPORTED_LANGUAGES,\n  UNSUPPORTED_SCRIPTS: [\'bn\', \'gu\']\n};';
  }

  fs.writeFileSync(filePath, fixedContent, 'utf8');
  console.log('File repaired and written.');
} else {
  console.log('File already complete.');
}