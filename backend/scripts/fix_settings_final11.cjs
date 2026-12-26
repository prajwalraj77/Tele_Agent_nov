const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/controllers/settingsController.js';
const content = fs.readFileSync(filePath, 'utf8');

const fixed = content
  .replace(/description\":/g, 'description:')
  .replace(/description\`:/g, 'description:');

fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/controllers/settingsController.js', content, 'utf8');
console.log('Fixed all description issues');