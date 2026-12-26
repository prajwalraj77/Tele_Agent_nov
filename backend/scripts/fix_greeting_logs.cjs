const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js';
const fileContent = fs.readFileSync(filePath, 'utf8');

const oldText = `    state.greetingProtectionTimeout = setTimeout(() => {
      state.greetingProtectionActive = false;
      state.greetingProtectionTimeout = null;
      console.log("[GREETING PROTECTION] Protection period ended");
    }, state.GREETING_PROTECTION_DURATION_MS);
  }

  console.log(
    \`[GREETING PROTECTION] Activated for \${state.GREETING_PROTECTION_DURATION_MS}ms\`,
  );`;

const newText = `    state.greetingProtectionTimeout = setTimeout(() => {
      state.greetingProtectionActive = false;
      state.greetingProtectionTimeout = null;
    }, state.GREETING_PROTECTION_DURATION_MS);
  }

  // Log activation (minimal)
  console.log(\`[GREETING PROTECTION] Activated for \${state.GREETING_PROTECTION_DURATION_MS}ms\`);`;

const content = fs.readFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js', 'utf8');
const newContent = content.replace(oldText, newText);
fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js', newContent, 'utf8');
console.log('Fixed greeting protection logs');