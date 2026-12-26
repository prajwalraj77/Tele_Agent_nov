const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
const content = fs.readFileSync(filePath, 'utf8');

// Fix the try-catch block at the end of the function
const oldText = `  try {
    return {
    };
  } catch (error) {`;

const newText = `  try {
    return {
    };
  } catch (error) {`;

const newContent = content.replace(
  '  try {\n    return {\n    };\n  } catch (error) {',
  '  try {\n    return {\n    };\n  } catch (error) {'
);

fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js', content, 'utf8');
console.log('Fixed');