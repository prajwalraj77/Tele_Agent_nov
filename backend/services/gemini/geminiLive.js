// ============================================================
// GEMINI LIVE SESSION
// ============================================================
// Handles Gemini Live audio, transcripts, interruptions, and tools.
// ============================================================

const { GoogleGenAI, Modality } = require("@google/genai");

const { buildSystemInstruction } = require("./geminiPrompts");

const { detectLanguage } = require("../language/detector");

const { callMonitor } = require("../call/monitor");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const MODEL = "gemini-3.1-flash-live-preview";

const END_CALL_TOOL = {
  name: "endCall",

  description:
    "Marks an intentional inbound call closure after a confirmed callback request, confirmed demo/showroom/test ride, or explicit customer decision to end the conversation.",

  parametersJsonSchema: {
    type: "object",

    properties: {
      reason: {
        type: "string",

        enum: [
          "callback_requested",
          "demo_visit_confirmed",
          "not_interested",
          "call_completed",
        ],

        description:
          "The reason the inbound call should be intentionally closed.\n" +
          "callback_requested: customer explicitly wants a callback.\n" +
          "demo_visit_confirmed: demo/showroom/test ride confirmed.\n" +
          "not_interested: customer explicitly rejects or declines interest.\n" +
          "call_completed: customer only wants to end the current conversation,\n" +
          "but has NOT expressed product disinterest.",
      },
    },

    required: ["reason"],

    additionalProperties: false,
  },
};

async function createGeminiLiveSession({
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

  // Voice configuration
  voiceName = "Kore",
  speakingStyle = "professional",
  customSpeakingInstructions = "",
}) {
  let closed = false;
  let opened = false;
  let responseActive = false;
  let session = null;
  let endCallSignaled = false;
  let firstAudioLogged = false;

  // Transcript buffers for safe accumulation
  let customerTranscriptBuffer = "";
  let agentTranscriptBuffer = "";
  let customerTurnId = 0;
  let agentTurnId = 0;
  let eventSequence = 0;

  // Per-buffer flush tracking (prevents duplicate flush of same utterance)
  let customerFlushed = false;
  let agentFlushed = false;

  // Session-closed state (prevents events after genuine session termination)
  let sessionClosed = false;

  // Live conversation logging state
  let liveConversationHeaderLogged = false;
  let currentLanguage = "kn";
  let wasInterrupted = false;

  // Greeting protection: preserve customer audio until the initial
  // Kannada greeting has completed and the buffered audio is flushed.
  let greetingInProgress = false;
  let greetingAudioBuffer = [];
  const GREETING_BUFFER_MAX = 100;
  let greetingOverflowWarningActive = false;

  // Flush in FIFO order. Keep greeting protection active until every
  // queued chunk has been accepted by the Gemini session.
  function flushGreetingAudio() {
    if (closed || !session || !greetingInProgress) {
      return;
    }

    while (greetingAudioBuffer.length > 0) {
      const bufferedAudio = greetingAudioBuffer[0];

      try {
        session.sendRealtimeInput({
          audio: {
            data: bufferedAudio,
            mimeType: "audio/pcm;rate=16000",
          },
        });

        // Remove only after sendRealtimeInput succeeds. A successfully
        // sent chunk is never retried, which prevents duplicate delivery.
        greetingAudioBuffer.shift();
      } catch (error) {
        // Recoverable send failure: preserve the failed chunk and all
        // later chunks in FIFO order. Do not allow new audio to bypass
        // the queue. Do not treat a transient send error as terminal -
        // calling onError here would close the session and destroy the
        // preserved queue. The greeting flush timer (or the next
        // turnComplete) retries the remaining chunks.
        console.error(
          "Failed to flush greeting audio; preserving queued audio:",
          error,
        );
        return;
      }
    }

    // Only now can incoming customer audio bypass the greeting queue.
    // greetingInProgress is only cleared on turnComplete or session close,
    // not when the buffer temporarily empties during an active greeting.
    greetingOverflowWarningActive = false;

    console.log(
      `[GREETING] Buffered customer audio flushed successfully. callId=${callId} callSid=${callSid}`,
    );
  }

  // Greeting timing metrics
  // Buffer metrics
  let greetingBufferBytes = 0;
  let greetingMaxBufferedBytes = 0;
  let greetingMaxBufferedDurationMs = 0;
  let greetingAudioChunksBuffered = 0;
  let greetingAudioChunksFlushed = 0;
  let greetingAudioChunksDropped = 0;

  // Flush state
  let greetingFlushInProgress = false;
  let greetingFlushTimer = null;

  // Periodically flush buffered customer audio during active greeting so
  // the 100-chunk buffer limit is not reached while the greeting plays.
  function startGreetingFlushTimer() {
    stopGreetingFlushTimer();
    greetingFlushTimer = setInterval(() => {
      flushGreetingAudio();
    }, 500);
  }

  function stopGreetingFlushTimer() {
    if (greetingFlushTimer) {
      clearInterval(greetingFlushTimer);
      greetingFlushTimer = null;
    }
  }

  // Greeting timing metrics
  // Buffer metrics

  // Flush state

  // Greeting timing metrics
  // Buffer metrics

  // Flush state

  // Language switch hysteresis: require multiple consistent detections
  // before switching away from Kannada, to avoid flipping on short or
  // ambiguous utterances.
  let pendingLanguageSwitch = null;
  let languageSwitchConfirmations = 0;
  const LANGUAGE_SWITCH_CONFIRMATIONS_REQUIRED = 2;

  let resolveReady;
  let rejectReady;

  const readyPromise = new Promise((resolve, reject) => {
    resolveReady = resolve;

    rejectReady = reject;
  });

  let readySettled = false;

  function resolveReadyOnce() {
    if (readySettled) {
      return;
    }

    readySettled = true;

    resolveReady();
  }

  function rejectReadyOnce(error) {
    if (readySettled) {
      return;
    }

    readySettled = true;

    rejectReady(error);
  }

  // ============================================================
  // TRANSCRIPT HELPER FUNCTIONS (session-scoped)
  // ============================================================

  // Flush customer transcript buffer with status
  function flushCustomerTranscript(status) {
    // Prevent duplicate flush of same utterance
    if (customerFlushed || sessionClosed) {
      return { hadContent: false };
    }
    if (!customerTranscriptBuffer) {
      return { hadContent: false };
    }

    const customerText = customerTranscriptBuffer.trim();
    if (!customerText) {
      // Buffer only contains whitespace, don't print empty transcript
      customerTranscriptBuffer = "";
      customerFlushed = true;
      return { hadContent: false };
    }

    // Detect language from customer speech - only switch on high/medium confidence
    const detection = detectLanguage(customerText);

    if (detection.language && detection.language !== currentLanguage) {
      // Require multiple consistent detections before switching,
      // to avoid flipping on short or ambiguous utterances.
      if (detection.confidence === "high" || detection.confidence === "medium") {
        if (pendingLanguageSwitch === detection.language) {
          languageSwitchConfirmations += 1;
        } else {
          pendingLanguageSwitch = detection.language;
          languageSwitchConfirmations = 1;
        }

        if (
          languageSwitchConfirmations >= LANGUAGE_SWITCH_CONFIRMATIONS_REQUIRED
        ) {
          console.log(
            "[LANGUAGE SWITCH]",
            `from=${currentLanguage}`,
            `to=${detection.language}`,
            `confidence=${detection.confidence}`,
            `evidence=${JSON.stringify(detection.evidence)}`,
          );
          currentLanguage = detection.language;
          pendingLanguageSwitch = null;
          languageSwitchConfirmations = 0;
        }
      }
      // Low confidence: never switch. Keep current language.
    } else if (detection.language && detection.language === currentLanguage) {
      // Same language confirmed: clear any pending switch.
      pendingLanguageSwitch = null;
      languageSwitchConfirmations = 0;
    }
    // detection.language === null (unsupported/ambiguous): keep current language.

    eventSequence++;
    const currentSequence = eventSequence;
    const turnId = ++customerTurnId;
    const transcript = {
      type: "user",
      text: customerText,
      status,
      turnId,
      timestamp: Date.now(),
      eventSequence: currentSequence,
      languageCode: currentLanguage,
      detectedLanguage: detection.language,
      detectedOutcome: detection.outcome,
      detectionConfidence: detection.confidence,
    };
    if (onTranscript) {
      onTranscript(transcript);
    }

    // Emit customer transcript monitoring event
    if (callId && callMonitor) {
      callMonitor.customerTranscript(callId, {
        text: customerText,
        languageCode: currentLanguage,
        detectedLanguage: detection.language,
        detectedOutcome: detection.outcome,
        detectionConfidence: detection.confidence,
        turnId,
        eventSequence: currentSequence,
        timestamp: Date.now(),
      });
      // Estimate tokens for customer input
      callMonitor.tokenUsage(callId, {
        inputTokens: Math.ceil(customerText.length / 4),
        outputTokens: 0,
        source: "estimate",
        isEstimate: true,
      });
    }

    // Log customer speech in chronological conversation format
    // Always display transcript (not behind debug flag)
    if (!liveConversationHeaderLogged) {
      console.log("");
      console.log("========================================");
      console.log("LIVE CONVERSATION");
      console.log("========================================");
      liveConversationHeaderLogged = true;
    }
    console.log("");
    console.log(`[CUSTOMER - ${currentLanguage}]`);
    console.log(customerText);
    customerTranscriptBuffer = "";
    customerFlushed = true; // Mark this utterance as flushed
    return { hadContent: true, turnId };
  }

  // Flush agent transcript buffer with status
  function flushAgentTranscript(status) {
    // Prevent duplicate flush of same utterance
    if (agentFlushed || sessionClosed) {
      return { hadContent: false };
    }
    if (!agentTranscriptBuffer) {
      return { hadContent: false };
    }
    const trimmedText = agentTranscriptBuffer.trim();
    if (!trimmedText) {
      // Buffer only contains whitespace, don't print empty transcript
      agentTranscriptBuffer = "";
      agentFlushed = true;
      return { hadContent: false };
    }

    eventSequence++;
    const currentSequence = eventSequence;
    const turnId = ++agentTurnId;
    const transcript = {
      type: "assistant",
      text: trimmedText,
      status,
      turnId,
      timestamp: Date.now(),
      eventSequence: currentSequence,
      languageCode: currentLanguage,
      detectedLanguage: currentLanguage,
      detectedOutcome: "SUPPORTED_HIGH",
      detectionConfidence: "high",
    };
    if (onTranscript) {
      onTranscript(transcript);
    }

    // Emit AI transcript monitoring event
    if (callId && callMonitor) {
      callMonitor.aiTranscript(callId, {
        text: trimmedText,
        languageCode: currentLanguage,
        detectedLanguage: currentLanguage,
        detectedOutcome: "SUPPORTED_HIGH",
        detectionConfidence: "high",
        turnId,
        eventSequence: currentSequence,
        timestamp: Date.now(),
      });
      // Estimate tokens for AI output
      callMonitor.tokenUsage(callId, {
        inputTokens: 0,
        outputTokens: Math.ceil(trimmedText.length / 4),
        source: "estimate",
        isEstimate: true,
      });
    }

    // Log AI response in chronological conversation format
    if (!liveConversationHeaderLogged) {
      console.log("");
      console.log("========================================");
      console.log("LIVE CONVERSATION");
      console.log("========================================");
      liveConversationHeaderLogged = true;
    }
    console.log("");
    console.log(`[AI - ${currentLanguage}]`);
    // Always print transcript text for live conversation display
    console.log(trimmedText);
    agentTranscriptBuffer = "";
    agentFlushed = true; // Mark this utterance as flushed
    return { hadContent: true, turnId };
  }

  // Finalize all pending transcripts on session close
  function finalizeTranscripts() {
    if (sessionClosed) return;

    if (customerTranscriptBuffer) {
      flushCustomerTranscript("incomplete");
    }
    if (agentTranscriptBuffer) {
      flushAgentTranscript("incomplete");
    }

    sessionClosed = true;
  }

  // Reset flushed flags when a new utterance begins
  function resetCustomerFlushed() {
    customerFlushed = false;
  }

  function resetAgentFlushed() {
    agentFlushed = false;
  }

  // Emit call.started monitoring event
  if (callId && callMonitor) {
    callMonitor.registerCall(callId, {
      customerExists,
      customerName,
      firstName,
      direction,
      model: MODEL,
      systemInstructionChars: null, // Will be set below
      customerContextChars: null, // Will be set below
      estimatedInitialTokens: null, // Will be set below
    });
  }

  // Build system instruction and capture its size for monitoring
  const systemInstruction = buildSystemInstruction({
    customerExists,
    firstName: firstName || customerName || null,
    previousSummary,
    direction,
  });

  const systemInstructionChars = systemInstruction
    ? systemInstruction.length
    : 0;
  const estimatedInitialTokens = Math.ceil(systemInstructionChars / 4);

  // Update the registered call with instruction details
  if (callId && callMonitor) {
    const existing = callMonitor.getCall(callId);
    if (existing) {
      // Re-register with complete info
      callMonitor.registerCall(callId, {
        customerExists,
        customerName,
        firstName,
        direction,
        model: MODEL,
        systemInstructionChars,
        customerContextChars: 0, // Updated below if customer context is available
        estimatedInitialTokens,
      });
    }
  }

  console.log("Creating Gemini Live session...");

  console.log("Customer exists:", customerExists);

  console.log("Customer name:", customerName || null);

  console.log("First name:", firstName || null);

  console.log("Previous summary:", Boolean(previousSummary));

  try {
    // Session creation - timing log removed

    session = await ai.live.connect({
      model: MODEL,

      config: {
        responseModalities: [Modality.AUDIO],

        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voiceName,
            },
          },
        },

        systemInstruction: {
          parts: [
            {
              text:
                systemInstruction +
                (customSpeakingInstructions
                  ? `\n\nSpeaking Style: ${speakingStyle}. ${customSpeakingInstructions}`
                  : `\n\nSpeaking Style: ${speakingStyle}.`),
            },
          ],
        },

        // Configure VAD and endpointing for better turn detection
        // This helps with detecting end of customer speech more reliably
        // especially for repeated short words like "hello hello hello"
        // Note: Supported in @google/genai v2.21.0+ for gemini-3.1-flash-live-preview
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            // Lower threshold for detecting speech start
            startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
            // Configure end of speech detection
            endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
            // Minimum silence duration before considering turn complete (in ms)
            // This is approximate - actual behavior depends on model
            prefixPaddingMs: 300,
            silenceDurationMs: 800,
          },
        },

        inputAudioTranscription: {},
        outputAudioTranscription: {},

        tools: [
          {
            functionDeclarations: [END_CALL_TOOL],
          },
        ],
      },

      callbacks: {
        onopen: () => {
          if (closed) {
            return;
          }

          opened = true;

          resolveReadyOnce();
        },

        onmessage: async (message) => {
          if (closed) {
            return;
          }

          const functionCalls = message?.toolCall?.functionCalls || [];

          if (functionCalls.length > 0 && session) {
            const functionResponses = [];

            for (const functionCall of functionCalls) {
              if (functionCall.name !== "endCall") {
                functionResponses.push({
                  id: functionCall.id,

                  name: functionCall.name,

                  response: {
                    result: "Unknown function.",
                  },
                });

                continue;
              }

              const reason =
                typeof functionCall.args?.reason === "string"
                  ? functionCall.args.reason
                  : "callback_requested";

              if (!endCallSignaled) {
                endCallSignaled = true;

                console.log("");
                console.log("=================================");

                console.log("GEMINI END CALL REQUEST");

                console.log("=================================");

                console.log("Reason:", reason);

                try {
                  await onEndCall?.({
                    reason,
                    args: functionCall.args || {},
                  });
                } catch (error) {
                  console.error("Failed to process Gemini endCall:", error);
                }
              }

              functionResponses.push({
                id: functionCall.id,

                name: functionCall.name,

                response: {
                  result:
                    "Call closure has been registered. Give one brief polite natural closing sentence and then stop.",
                },
              });
            }

            try {
              session.sendToolResponse({
                functionResponses,
              });
            } catch (error) {
              console.error("Failed to send Gemini tool response:", error);

              onError?.(error);
            }
          }

          const serverContent = message?.serverContent;

          if (!serverContent) {
            return;
          }

          if (serverContent.interrupted === true) {
            // Preserve agent transcript as interrupted
            const flushResult = flushAgentTranscript("interrupted");
            // Do NOT flush customer buffer - customer may continue speaking

            responseActive = false;
            firstAudioLogged = false;

            if (flushResult.hadContent) {
              console.log("GEMINI RESPONSE INTERRUPTED");
            }

            // Emit interruption monitoring event
            if (callId && callMonitor) {
              callMonitor.callInterrupted(callId, {
                interruptedTurnId: agentTurnId || null,
                source: "customer",
                aiAudioStopped: true,
                customerSpeechCaptured: false,
                aiResumed: false,
                timestampMs: Date.now(),
              });
            }

            wasInterrupted = true;

            onInterrupted?.();

            return;
          }

          const modelParts = serverContent.modelTurn?.parts || [];

          if (modelParts.length > 0 && !responseActive) {
            responseActive = true;
            firstAudioLogged = false;

            // Emit AI response started monitoring event
            if (callId && callMonitor) {
              callMonitor.aiResponseStarted(callId, {
                turnId: agentTurnId + 1,
                timestampMs: Date.now(),
              });

              // If we were previously interrupted, mark as resumed
              if (wasInterrupted) {
                callMonitor.callResumed(callId, {
                  turnId: agentTurnId + 1,
                  timestampMs: Date.now(),
                });
                wasInterrupted = false;
              }
            }

            onResponseStart?.();
          }

          for (const part of modelParts) {
            if (closed) {
              return;
            }

            if (part.inlineData?.data) {
              if (!firstAudioLogged) {
                firstAudioLogged = true;
              }

              onAudio?.(part.inlineData.data);
            }
          }

          if (serverContent.inputTranscription?.text) {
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

            // Check for completion boundary - flush when finished is true
            if (transcription.finished === true) {
              flushCustomerTranscript("completed");
            }
          }

          if (serverContent.outputTranscription?.text) {
            const transcription = serverContent.outputTranscription;

            // If previous agent utterance was flushed, start fresh
            if (agentFlushed) {
              resetAgentFlushed();
            }
            // Accumulate agent transcription text
            agentTranscriptBuffer += transcription.text;

            // Check for completion boundary
            if (transcription.finished === true) {
              flushAgentTranscript("completed");
            }
          }

          if (serverContent.turnComplete === true) {
            // Do NOT flush agent buffer on turnComplete.
            // The finished flag from outputTranscription is the authoritative completion signal.
            // If the session terminates before finished arrives, finalizeTranscripts() will preserve remaining text as incomplete.

            if (responseActive) {
              responseActive = false;
              firstAudioLogged = false;

              // Emit AI response completed monitoring event
              if (callId && callMonitor) {
                callMonitor.aiResponseCompleted(callId, {
                  turnId: agentTurnId,
                  responseDurationMs: null, // Will be updated if we have start time
                  timestampMs: Date.now(),
                });
              }

              onResponseComplete?.();
            }

            // Flush customer audio only after the greeting turn completes.
            // Also retries any queued audio preserved after a previous
            // synchronous send failure. greetingInProgress stays true while
            // chunks remain undelivered so the periodic flush timer can
            // retry them; it is only cleared when the queue is fully drained.
            if (greetingInProgress && !closed) {
              flushGreetingAudio();
              if (greetingAudioBuffer.length === 0) {
                stopGreetingFlushTimer();
                greetingInProgress = false;
                console.log(
                  `[GREETING] Greeting audio queue drained. callId=${callId} callSid=${callSid}`,
                );
              }
            }
          }
        },

        onerror: (error) => {
          console.error("Gemini Live error:", error);

          rejectReadyOnce(error);

          // If the session was successfully opened (ready), treat this error as terminal.
          // The ws library does not guarantee onclose fires promptly after onerror.
          // We must finalize transcripts and close the underlying connection to prevent zombie state.
          if (opened && readySettled) {
            if (!closed) {
              closed = true;
              opened = false;
              responseActive = false;
              stopGreetingFlushTimer();
              greetingInProgress = false;

              if (greetingAudioBuffer.length > 0) {
                console.error(
                  `[GREETING] Session error with ${greetingAudioBuffer.length} undelivered greeting audio chunks. callId=${callId} callSid=${callSid}`,
                );
              }
              greetingAudioBuffer = [];
              greetingOverflowWarningActive = false;

              // Finalize pending transcripts as incomplete
              finalizeTranscripts();

              // Close the underlying Gemini WebSocket connection
              try {
                session?.close();
              } catch (closeError) {
                console.error(
                  "Error closing Gemini session from onerror:",
                  closeError,
                );
              }
            }
          }
          // If not yet opened (readySettled=false), the catch block in the outer function
          // handles cleanup. onclose will fire subsequently and call finalizeTranscripts() again (idempotent).

          // Notify external callback safely - don't let callback exceptions prevent cleanup
          try {
            onError?.(error);
          } catch (callbackError) {
            console.error("Error in onError callback:", callbackError);
          }
        },

        onclose: (event) => {
          opened = false;

          responseActive = false;
          stopGreetingFlushTimer();
          greetingInProgress = false;

          if (greetingAudioBuffer.length > 0) {
            console.error(
              `[GREETING] Session closed with ${greetingAudioBuffer.length} undelivered greeting audio chunks. callId=${callId} callSid=${callSid}`,
            );
          }
          greetingAudioBuffer = [];
          greetingOverflowWarningActive = false;

          // Mark session as closed to prevent any further transcript processing
          closed = true;

          if (!readySettled) {
            rejectReadyOnce(
              new Error("Gemini Live session closed before becoming ready."),
            );
          }

          // Finalize any pending transcripts
          finalizeTranscripts();

          // Emit call.completed if the session closed without normal finalization
          if (callId && callMonitor) {
            callMonitor.callCompleted(callId, {
              durationMs: null,
              customerUtteranceCount: 0,
              aiResponseCount: 0,
              interruptionCount: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              fastestResponse: null,
              slowestResponse: null,
              finalCallStatus: "disconnected",
              transcriptPersistence: "unknown",
              analysisStatus: "unknown",
              error: "WebSocket disconnected",
            });
          }

          onClose?.(event);
        },
      },
    });

    await Promise.race([
      readyPromise,

      new Promise((_, reject) => {
        setTimeout(
          () => reject(new Error("Gemini Live connection timed out.")),
          15000,
        );
      }),
    ]);

    if (closed) {
      try {
        session.close();
      } catch {}

      throw new Error("Gemini session closed during initialization.");
    }

    console.log(
      `[TIMING] gemini_session_ready ${Date.now()} callId=${callId} callSid=${callSid}`,
    );

    return {
      sendAudio(base64Audio) {
        if (closed || !opened || !session || !base64Audio) {
          return;
        }

        // Queue customer audio while the greeting is active or while
        // previously queued audio is waiting to be flushed.
        if (greetingInProgress || greetingAudioBuffer.length > 0) {
          if (greetingAudioBuffer.length >= GREETING_BUFFER_MAX) {
            if (!greetingOverflowWarningActive) {
              greetingOverflowWarningActive = true;

              console.warn(
                `[GREETING] Audio buffer limit reached (${GREETING_BUFFER_MAX}). Dropping incoming audio chunks until space is available. callId=${callId} callSid=${callSid}`,
              );
            }

            return;
          }

          greetingAudioBuffer.push(base64Audio);
          return;
        }

        try {
          session.sendRealtimeInput({
            audio: {
              data: base64Audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } catch (error) {
          console.error("Failed to send audio to Gemini:", error);
          onError?.(error);
        }
      },

      sendText(text) {
        if (closed || !opened || !session || !text) {
          return;
        }

        try {
          session.sendRealtimeInput({
            text,
          });
        } catch (error) {
          console.error("Failed to send text to Gemini:", error);

          onError?.(error);
        }
      },

      sendClientContent(params) {
        if (closed || !opened || !session) {
          return;
        }

        // Activate greeting protection before submitting the greeting.
        greetingInProgress = true;
        greetingOverflowWarningActive = false;

        try {
          session.sendClientContent(params);

          // Periodically flush buffered customer audio during active greeting
          // so the 100-chunk limit is not reached while the greeting plays.
          startGreetingFlushTimer();
        } catch (error) {
          // The greeting was not accepted. Restore normal audio handling.
          stopGreetingFlushTimer();
          greetingInProgress = false;
          greetingAudioBuffer = [];
          greetingOverflowWarningActive = false;

          console.error("Failed to send client content to Gemini:", error);
          onError?.(error);
        }
      },

      isOpen() {
        return opened && !closed;
      },

      isClosed() {
        return closed;
      },

      close() {
        if (closed) {
          return;
        }

        closed = true;

        opened = false;

        responseActive = false;

        stopGreetingFlushTimer();
        greetingInProgress = false;

        if (greetingAudioBuffer.length > 0) {
          console.error(
            `[GREETING] Session closed with ${greetingAudioBuffer.length} undelivered greeting audio chunks. callId=${callId} callSid=${callSid}`,
          );
        }
        greetingAudioBuffer = [];
        greetingOverflowWarningActive = false;

        // Finalize any pending transcripts
        finalizeTranscripts();

        try {
          session?.close();
        } catch (error) {
          console.error("Error closing Gemini session:", error);
        }
      },
    };
  } catch (error) {
    closed = true;
    opened = false;
    try {
      session?.close();
    } catch {}
    console.error("Failed to create Gemini Live session:", error);
    throw error;
  }
}

module.exports = {
  createGeminiLiveSession,
};
