const fs = require('fs');
const p = 'c:/Users/prajwal raj/Desktop/ai-voice-platform/backend/transports/exotel/exotelStream.js';
let c = fs.readFileSync(p, 'utf8');

// Fix 1: Remove noisy ensure_voice_agent_start/end and customer_last_audio_chunk in media handler
const oldMediaHandler = `            }

            console.log(\`[TIMING] ensure_voice_agent_start \${Date.now()} callSid=\${state.callSid} source=media\`);

            const agent =
              await callManager.ensureVoiceAgent(
                data,
              );

            console.log(\`[TIMING] ensure_voice_agent_end \${Date.now()} callSid=\${state.callSid} source=media\`);

            if (
              agent &&
              !state.callFinalized
            ) {
              agent.sendAudio(
                customerAudio,
              );
            } else if (
              !state.callFinalized
            ) {
              state.pendingCustomerAudio.push(
                customerAudio,
              );
            }

          state.lastCustomerAudioChunkAt = Date.now();
          console.log(\`[TIMING] customer_last_audio_chunk \${state.lastCustomerAudioChunkAt}\`);

        }
          return;
        }`;

const newMediaHandler = `            }

            const agent =
              await callManager.ensureVoiceAgent(
                data,
              );

            if (
              agent &&
              !state.callFinalized
            ) {
              agent.sendAudio(
                customerAudio,
              );
            } else if (
              !state.callFinalized
            ) {
              state.pendingCustomerAudio.push(
                customerAudio,
              );
            }

          state.lastCustomerAudioChunkAt = Date.now();
          // customer_last_audio_chunk timing removed - too noisy per packet

        }
          return;
        }`;

if (!c.includes(oldMediaHandler)) {
    console.log('OLD MEDIA HANDLER NOT FOUND');
    process.exit(1);
}
c = c.replace(oldMediaHandler, newMediaHandler);

// Fix 2: Keep ensure_voice_agent_start/end only in start event handler (they're already there correctly)
// The start event handler already has the timing logs which is correct

fs.writeFileSync(p, c);
console.log('exotelStream.js fixed');