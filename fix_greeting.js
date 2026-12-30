const fs = require('fs');
const path = require('path');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
let content = fs.readFileSync(filePath, 'utf8');
let lines = content.split('\n');
let newLines = [];
let skipNext = false;

for (let i = 0; i < lines.length; i++) {
  if (skipNext) {
    skipNext = false;
    continue;
  }
  if (lines[i].match(/^\s+let greetingStartTime = null;$/)) {
    // Skip this line and the next 2 lines (greetingFirstAudioAt, greetingEndTime)
    skipNext = true;
    continue;
  }
  newLines.push(lines[i]);
}

fs.writeFileSync(filePath, newLines.join('\n'));
console.log('Fixed duplicate greetingStartTime declarations');
