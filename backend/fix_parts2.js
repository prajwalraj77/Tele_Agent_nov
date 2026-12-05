const fs = require('fs');
const p = 'c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
let c = fs.readFileSync(p, 'utf8');

// Fix the parts array - replace everything between systemInstruction: { and inputAudioTranscription:
const startIdx = c.indexOf('systemInstruction: {');
const endIdx = c.indexOf('inputAudioTranscription:', startIdx);

if (startIdx === -1 || endIdx === -1) {
    console.log('Could not find markers');
    process.exit(1);
}

const before = c.slice(0, startIdx);
const after = c.slice(endIdx);

const newMiddle = `systemInstruction: {
            parts: [
              {
                text:
                  systemInstruction,
              },
            ],
          },`;

const newContent = before + newMiddle + after;

if (newContent === c) {
    console.log('No changes made');
    process.exit(1);
}

fs.writeFileSync(p, newContent);
console.log('Fixed parts array');