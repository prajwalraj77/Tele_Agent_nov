const fs = require('fs');
const p = 'c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelCall.js';
let c = fs.readFileSync(p, 'utf8');
c = c.replace(/\r\n/g, '\n');

// Fix transcript logging to use [VOICE] CUSTOMER / [VOICE] AGENT format
const oldTranscript = `onTranscript: (transcript) => {
            if (state.callFinalized) {
              return;
            }

            addTranscript(state.conversation, transcript);

            if (transcript?.type === "user") {
              onCustomerActivity?.();
            }

            if (transcript?.text) {
              console.log(\`Gemini \${transcript.type}: \${transcript.text}\`);
            }
          },`;

const newTranscript = `onTranscript: (transcript) => {
            if (state.callFinalized) {
              return;
            }

            addTranscript(state.conversation, transcript);

            if (transcript?.type === "user") {
              onCustomerActivity?.();
            }

            if (transcript?.text) {
              const label = transcript.type === "user" ? "CUSTOMER" : "AGENT";
              console.log(\`[VOICE] \${label}: \${transcript.text}\`);
            }
          },`;

if (!c.includes(oldTranscript)) {
    console.log('OLD TRANSCRIPT NOT FOUND');
    process.exit(1);
}
c = c.replace(oldTranscript, newTranscript);

fs.writeFileSync(p, c);
console.log('exotelCall.js transcript fixed');