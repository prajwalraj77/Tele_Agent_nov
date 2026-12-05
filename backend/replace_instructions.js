const fs = require('fs');

const backup = fs.readFileSync('c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiPrompts.js.bak', 'utf8');
let content = backup;

const newInstructions = fs.readFileSync('c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/new_instructions.txt', 'utf8');

let i = content.indexOf('const TEJO_EV_INSTRUCTIONS = `');
if (i !== -1) {
  let e = content.indexOf('`;', i) + 1;
  content = content.slice(0, i) + newInstructions + content.slice(e);
}

fs.writeFileSync('c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiPrompts.js', content);
console.log('Updated');