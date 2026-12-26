const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
const content = fs.readFileSync(filePath, 'utf8');

const oldText = `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`;

const newText = `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Flush previous customer utterance if we have accumulated text and new transcription starts
                if (customerTranscriptBuffer && transcription.text) {
                  flushCustomerTranscript("completed");
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`;

const content = fs.readFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js', 'utf8');
const newContent = content.replace(
  `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`,
  `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Flush previous customer utterance if we have accumulated text and new transcription starts
                if (customerTranscriptBuffer && transcription.text) {
                  flushCustomerTranscript("completed");
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`
);

const newContent = content.replace(
  `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`,
  `              if (
                serverContent
                  .inputTranscription
                  ?.text
              ) {
                const transcription = serverContent.inputTranscription;
                // If previous customer utterance was flushed, start fresh
                if (customerFlushed) {
                  resetCustomerFlushed();
                }
                // Flush previous customer utterance if we have accumulated text and new transcription starts
                if (customerTranscriptBuffer && transcription.text) {
                  flushCustomerTranscript("completed");
                }
                // Accumulate customer transcription text
                customerTranscriptBuffer += transcription.text;
                console.log(\`[TRANSCRIPT DEBUG] Customer input: "\${transcription.text}", finished: \${transcription.finished}\`);

                // Diagnostic logging for customer speech recognition
                // is handled in flushCustomerTranscript via LIVE CONVERSATION format.

                // Check for completion boundary - flush when finished is true
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }`
);

fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js', newContent, 'utf8');
console.log('Fixed');