const fs = require('fs');
const backup = fs.readFileSync('services/gemini/geminiPrompts.js.bak', 'utf8');
let content = backup;

const newInstructions = require('./new_instructions_data.js');

let i = content.indexOf('const TEJO_EV_INSTRUCTIONS = `');
if (i !== -1) {
  let e = content.indexOf('`;', i) + 1;
  content = content.slice(0, i) + newInstructions + content.slice(e);
}

fs.writeFileSync('services/gemini/geminiPrompts.js', content);
console.log('Updated instructions');