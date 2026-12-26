// ============================================================
// VOICE AGENT ORCHESTRATOR
// ============================================================
// Connects Gemini Live with the Exotel call manager.
// Handles the inbound customer conversation lifecycle.
// ============================================================

const {
  createGeminiLiveSession,
} = require("../services/gemini/geminiLive");

const {
  buildInitialGreeting,
} = require("../services/gemini/geminiPrompts");

const { callMonitor } = require("../services/call/monitor");

const Settings = require("../models/Settings");

async function createVoiceAgent({
  customerExists = false,
  customerName = null,
  firstName = null,
  previousSummary = null,
  direction = "inbound",
  callId = null,
  callSid = null,

  onAudio,
  onTranscript,
  onInterrupted,
  onResponseStart,
  onResponseComplete,
  onEndCall,
  onError,
  onClose,
}) {
  let geminiSession = null;
  let closed = false;

  // Fetch saved voice settings
  let voiceSettings = {};
  try {
    const settings = await Settings.findOne();
    if (settings) {
      voiceSettings = {
        voiceName: settings.voiceName,
        speakingStyle: settings.speakingStyle,
        customSpeakingInstructions: settings.customSpeakingInstructions,
      };
    }
  } catch (settingsError) {
    console.warn("Failed to load voice settings, using defaults:", settingsError.message);
  }

  try {
    // ========================================================
    // CREATE GEMINI LIVE SESSION
    // ========================================================

    geminiSession = await createGeminiLiveSession({
      customerExists,
      customerName,
      firstName,
      previousSummary,
      direction,
      callId,
      callSid,

      // Voice configuration
      voiceName: voiceSettings.voiceName,
      speakingStyle: voiceSettings.speakingStyle,
      customSpeakingInstructions: voiceSettings.customSpeakingInstructions,

      onAudio: (audioData) => {
        if (closed) {
          return;
        }

        onAudio?.(audioData);
      },

      onTranscript: (transcript) => {
        if (closed) {
          return;
        }

        // Emit monitoring event for transcript
        if (callId && callMonitor) {
          if (transcript.type === "user") {
            callMonitor.customerTranscript(callId, {
              text: transcript.text,
              languageCode: transcript.languageCode,
              turnId: transcript.turnId,
              eventSequence: transcript.eventSequence,
              timestamp: transcript.timestamp || Date.now(),
            });
          } else if (transcript.type === "assistant") {
            callMonitor.aiTranscript(callId, {
              text: transcript.text,
              languageCode: transcript.languageCode,
              turnId: transcript.turnId,
              eventSequence: transcript.eventSequence,
              timestamp: transcript.timestamp || Date.now(),
            });
          }
        }

        onTranscript?.(transcript);
      },

      onInterrupted: () => {
        if (closed) {
          return;
        }

        // Emit interruption monitoring event
        if (callId && callMonitor) {
          callMonitor.callInterrupted(callId, {
            interruptedTurnId: null,
            source: "customer",
            aiAudioStopped: true,
            customerSpeechCaptured: false,
            aiResumed: false,
            timestampMs: Date.now(),
          });
        }

        onInterrupted?.();
      },

      onResponseStart: () => {
        if (closed) {
          return;
        }

        // Emit AI response started monitoring event
        if (callId && callMonitor) {
          callMonitor.aiResponseStarted(callId, {
            turnId: null,
            timestampMs: Date.now(),
          });
        }

        onResponseStart?.();
      },

      onResponseComplete: () => {
        if (closed) {
          return;
        }

        // Emit AI response completed monitoring event
        if (callId && callMonitor) {
          callMonitor.aiResponseCompleted(callId, {
            turnId: null,
            responseDurationMs: null,
            timestampMs: Date.now(),
          });
        }

        onResponseComplete?.();
      },

      onEndCall: (data) => {
        if (closed) {
          return;
        }

        onEndCall?.(data);
      },

      onError: (error) => {
        if (closed) {
          return;
        }

        onError?.(error);
      },

      onClose: (event) => {
        onClose?.(event);
      },
    });

    // ========================================================
    // SESSION MAY HAVE BEEN CLOSED DURING INITIALIZATION
    // ========================================================

    if (closed) {
      geminiSession.close();

      throw new Error(
        "Voice Agent closed during initialization.",
      );
    }

    console.log("Voice Agent created successfully.");

    // ========================================================
    // TRIGGER INITIAL KANNADA GREETING
    // ========================================================
    // The Gemini Live session waits for user input before generating
    // its first response. Proactively send the Kannada greeting via
    // sendClientContent() (deterministic, turnComplete=true) so the
    // model speaks immediately instead of waiting ~13.7s for customer
    // audio. The greeting is sent before any customer audio is flushed,
    // so it is processed as the first user turn.
    // ========================================================
    try {
      const greetingText = buildInitialGreeting(
        { name: firstName || customerName },
        [],
        direction,
      );
      console.log(
        `[TIMING] greeting_trigger_send ${Date.now()} callId=${callId} callSid=${callSid}`,
      );
      geminiSession.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [{ text: greetingText }],
          },
        ],
        turnComplete: true,
      });
      console.log(
        `[TIMING] greeting_trigger_complete ${Date.now()} callId=${callId} callSid=${callSid}`,
      );
    } catch (greetingError) {
      console.error("Failed to send initial greeting:", greetingError);
    }

    return geminiSession;
  } catch (error) {
    console.error(
      "Failed to create Voice Agent:",
      error,
    );

    if (geminiSession) {
      geminiSession.close();
      geminiSession = null;
    }

    throw error;
  }
}

module.exports = {
  createVoiceAgent,
};