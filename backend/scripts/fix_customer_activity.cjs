const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js';
const content = fs.readFileSync(filePath, 'utf8');

const oldText = `    if (state.noResponseActive) {
      console.log(
        "Customer activity detected. Resetting no-response timer.",
      );

      stopNoResponseMonitoring();
    }
  }`;

const newText = `    if (state.noResponseActive) {
      stopNoResponseMonitoring();
    }`;

const newContent = content.replace(oldText, newText);
fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js', newContent, 'utf8');
console.log('Fixed customer activity log');