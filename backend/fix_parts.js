const fs = require('fs');
const p = 'c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
let c = fs.readFileSync(p, 'utf8');

// Fix the parts array - remove the empty object after the main systemInstruction
const oldText = `systemInstruction: {
            parts: [
              {
                text:
                  systemInstruction,
              },


              {
                text: \`\`
            },
            ],`;

const newText = `systemInstruction: {
            parts: [
              {
                text:
                  systemInstruction,
              },
            ],`;

if (!c.includes(oldText)) {
    console.log('OLD TEXT NOT FOUND');
    process.exit(1);
}

c = c.replace(oldText, newText);
fs.writeSync(fs.openSync(p, 'w'), c);
console.log('Fixed parts array');