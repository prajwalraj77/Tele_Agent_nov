const fs = require("fs");
let content = fs.readFileSync("C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/language/detector.js", "utf8");
if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);
const fixed = content + "\n\n// Export all functions\nmodule.exports = {\n  detectLanguage,\n  detectExplicitRequest,\n  isAmbiguous,\n  isTechnicalTermsOnly,\n  MARKERS,\n  HI_DISCRIMINATORS,\n  MR_DISCRIMINATORS,\n  TECHNICAL_STOPLIST,\n  AMBIGUOUS_STOPLIST,\n  LANGUAGE_KEYWORDS,\n  SPEECH_KEYWORDS,\n  SCRIPT_RANGES,\n  SUPPORTED_LANGUAGES,\n  UNSUPPORTED_SCRIPTS: ["bn", "gu"]\n};";
fs.writeFileSync("C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/language/detector.js", fixed, "utf8");
console.log("Fixed");