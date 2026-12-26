const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js';
const fileContent = fs.readFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js', 'utf8');

const oldText = `    console.log(
      "No-response monitoring started.",
    );`;

const newText = ``;

const newContent = fileContent.replace(oldText, '');
fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js', fileContent.replace(oldText, ''), 'utf8');
console.log('Fixed no-response monitoring log');