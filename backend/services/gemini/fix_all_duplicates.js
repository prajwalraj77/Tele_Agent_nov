const fs = require('fs');
const path = require('path');
const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
let content = fs.readFileSync(filePath, 'utf8');
let lines = content.split('\n');
let newLines = [];
let declarations = new Map();
let linesToRemove = new Set();

for (let i = 0; i < lines.length; i++) {
  const match = lines[i].match(/^\s*(let\s+\w+)\s*=/);
  if (match) {
    const varName = match[1];
    if (declarations.has(varName)) {
      // Skip this line (duplicate declaration)
      continue;
    }
    declarations.set(varName, i);
  }
  newLines.push(lines[i]);
}

fs.writeFileSync(filePath, newLines.join('\n'));
console.log('Fixed duplicate variable declarations');

// Print remaining declarations
console.log('\nRemaining declarations:');
newLines.forEach((line, i) => {
  if (line.match(/^\s*let\s+\w+\s*=/)) {
    console.log(`  Line ${i + 1}: ${line.trim()}`);
  }
});
