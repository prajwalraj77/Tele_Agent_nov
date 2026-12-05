// ============================================================
// GEMINI LIVE SESSION
// ============================================================
// Handles Gemini Live audio, transcripts, interruptions, and tools.
// ============================================================

const {
  GoogleGenAI,
  Modality,
} = require("@google/genai");

const {
  buildSystemInstruction,
} = require("./geminiPrompts");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const MODEL =
  "gemini-3.1-flash-live-preview";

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

    required: [
      "reason",
    ],

    additionalProperties: false,
  },
};

async function createGeminiLiveSession({
  customerExists = false,
  customerName = null,
  firstName = null,
  previousSummary = null,
  direction = "inbound",

  onAudio,
  onTranscript,
  onInterrupted,
  onResponseStart,
  onResponseComplete,
  onEndCall,
  onError,
  onClose,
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

  let resolveReady;
  let rejectReady;

  const readyPromise =
    new Promise(
      (resolve, reject) => {
        resolveReady =
          resolve;

        rejectReady =
          reject;
      },
    );

  let readySettled =
    false;

  function resolveReadyOnce() {
    if (readySettled) {
      return;
    }

    readySettled =
      true;

    resolveReady();
  }

  function rejectReadyOnce(
    error,
  ) {
    if (readySettled) {
      return;
    }

    readySettled =
      true;

    rejectReady(error);
  }

  // Flush customer transcript buffer with status
  function flushCustomerTranscript(status) {
    // Prevent duplicate flush of same utterance
    if (customerFlushed || sessionClosed) {
      return null;
    }
    if (!customerTranscriptBuffer) {
      return null;
    }

    eventSequence++;
    const turnId = ++customerTurnId;
    const transcript = {
      type: "user",
      text: customerTranscriptBuffer.trim(),
      status,
      turnId,
      timestamp: Date.now(),
      eventSequence: eventSequence++,
    };
    if (status === "completed" && onTranscript) {
      onTranscript(transcript);
    } else if ((status === "incomplete" || status === "interrupted") && onTranscript) {
      onTranscript(transcript);
    }
    customerTranscriptBuffer = "";
    customerFlushed = true; // Mark this utterance as flushed
    return turnId;
  }

  // Flush agent transcript buffer with status
  function flushAgentTranscript(status) {
    // Prevent duplicate flush of same utterance
    if (agentFlushed || sessionClosed) {
      return null;
    }
    if (!agentTranscriptBuffer) {
      return null;
    }

    eventSequence++;
    const turnId = ++agentTurnId;
    const transcript = {
      type: "assistant",
      text: agentTranscriptBuffer.trim(),
      status,
      turnId,
      timestamp: Date.now(),
      eventSequence: eventSequence++,
    };
    if (status === "completed" && onTranscript) {
      onTranscript(transcript);
    } else if ((status === "incomplete" || status === "interrupted") && onTranscript) {
      onTranscript(transcript);
    }
    agentTranscriptBuffer = "";
    agentFlushed = true; // Mark this utterance as flushed
    return turnId;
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

  const systemInstruction =
    buildSystemInstruction({
      customerExists,
      firstName:
        firstName ||
        customerName ||
        null,
      previousSummary,
      direction,
    });

  console.log("");
  console.log(
    "=================================",
  );
  console.log(
    "CREATING GEMINI LIVE SESSION",
  );
  console.log(
    "=================================",
  );

  console.log(
    "Customer exists:",
    customerExists,
  );

  console.log(
    "Customer name:",
    customerName ||
      null,
  );

  console.log(
    "First name:",
    firstName ||
      null,
  );

  console.log(
    "Previous summary:",
    Boolean(
      previousSummary,
    ),
  );

  try {
    console.log(`[TIMING] gemini_session_create_start ${Date.now()}`);

    session =
      await ai.live.connect({
        model:
          MODEL,

        config: {
          responseModalities: [
            Modality.AUDIO,
          ],

          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName:
                  "Sadachbia",
              },
            },
          },

          systemInstruction: {
            parts: [
              {
                text:
                  systemInstruction,
              },
            ],
          },inputAudioTranscription: {},

          outputAudioTranscription: {},

          tools: [
            {
              functionDeclarations: [
                END_CALL_TOOL,
              ],
            },
          ],
        },

        callbacks: {
          onopen: () => {
            if (closed) {
              return;
            }

            opened =
              true;

            console.log(
              "=================================",
            );

            console.log(
              "GEMINI LIVE SESSION CONNECTED",
            );

            console.log(
              "=================================",
            );

            console.log(`[TIMING] gemini_session_ready ${Date.now()}`);

            resolveReadyOnce();
          },

          onmessage:
            async (
              message,
            ) => {
              if (closed) {
                return;
              }

              const functionCalls =
                message?.toolCall
                  ?.functionCalls ||
                [];

              if (
                functionCalls.length >
                  0 &&
                session
              ) {
                const functionResponses =
                  [];

                for (
                  const functionCall of
                    functionCalls
                ) {
                  if (
                    functionCall.name !==
                    "endCall"
                  ) {
                    functionResponses.push({
                      id:
                        functionCall.id,

                      name:
                        functionCall.name,

                      response: {
                        result:
                          "Unknown function.",
                      },
                    });

                    continue;
                  }

                  const reason =
                    typeof
                      functionCall
                        .args
                        ?.reason ===
                    "string"
                      ? functionCall
                          .args
                          .reason
                      : "callback_requested";

                  if (
                    !endCallSignaled
                  ) {
                    endCallSignaled =
                      true;

                    console.log("");
                    console.log(
                      "=================================",
                    );

                    console.log(
                      "GEMINI END CALL REQUEST",
                    );

                    console.log(
                      "=================================",
                    );

                    console.log(
                      "Reason:",
                      reason,
                    );

                    try {
                      await onEndCall?.({
                        reason,

                        args:
                          functionCall.args ||
                          {},
                      });
                    } catch (
                      error
                    ) {
                      console.error(
                        "Failed to process Gemini endCall:",
                        error,
                      );
                    }
                  }

                  functionResponses.push({
                    id:
                      functionCall.id,

                    name:
                      functionCall.name,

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
                } catch (
                  error
                ) {
                  console.error(
                    "Failed to send Gemini tool response:",
                    error,
                  );

                  onError?.(
                    error,
                  );
                }
              }

              const serverContent =
                message?.serverContent;

              if (
                !serverContent
              ) {
                return;
              }

              if (
                serverContent.interrupted ===
                true
              ) {
                // Preserve agent transcript as interrupted
                flushAgentTranscript("interrupted");
                // Do NOT flush customer buffer - customer may continue speaking

                responseActive =
                  false;
                firstAudioLogged = false;

                console.log(
                  "GEMINI RESPONSE INTERRUPTED",
                );

                onInterrupted?.();

                return;
              }

              const modelParts =
                serverContent
                  .modelTurn
                  ?.parts ||
                [];

              if (
                modelParts.length >
                  0 &&
                !responseActive
              ) {
                responseActive =
                  true;
                firstAudioLogged = false;

                console.log(`[TIMING] gemini_response_start ${Date.now()}`);

                onResponseStart?.();
              }

              for (
                const part of
                  modelParts
              ) {
                if (closed) {
                  return;
                }

                if (
                  part.inlineData
                    ?.data
                ) {
                  if (!firstAudioLogged) {
                    console.log(`[TIMING] gemini_first_audio ${Date.now()}`);
                    firstAudioLogged = true;
                  }

                  onAudio?.(
                    part
                      .inlineData
                      .data,
                  );
                }
              }

              if (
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

                // Check for completion boundary
                if (transcription.finished === true) {
                  flushCustomerTranscript("completed");
                }
              }

              if (
                serverContent
                  .outputTranscription
                  ?.text
              ) {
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

              if (
                serverContent
                  .turnComplete ===
                true
              ) {
                console.log(`[TIMING] gemini_turn_detected ${Date.now()}`);

                // Fallback: if agent buffer has content but no finished flag, preserve as incomplete
                if (agentTranscriptBuffer && !sessionClosed) {
                  flushAgentTranscript("incomplete");
                }
                // Note: Do NOT flush customer buffer on turnComplete - customer boundary is finished flag

                if (
                  responseActive
                ) {
                  responseActive =
                    false;
                  firstAudioLogged = false;

                  onResponseComplete?.();
                }
              }
            },

          onerror:
            (
              error,
            ) => {
              console.error(
                "Gemini Live error:",
                error,
              );

              rejectReadyOnce(
                error,
              );

              onError?.(
                error,
              );
            },

          onclose:
            (
              event,
            ) => {
              opened =
                false;

              responseActive =
                false;

              if (
                !readySettled
              ) {
                rejectReadyOnce(
                  new Error(
                    "Gemini Live session closed before becoming ready.",
                  ),
                );
              }

              // Finalize any pending transcripts
              finalizeTranscripts();

              onClose?.(
                event,
              );
            },
        },
      });

    await Promise.race([
      readyPromise,

      new Promise(
        (
          _,
          reject,
        ) => {
          setTimeout(
            () =>
              reject(
                new Error(
                  "Gemini Live connection timed out.",
                ),
              ),
            15000,
          );
        },
      ),
    ]);

    if (closed) {
      try {
        session.close();
      } catch {}

      throw new Error(
        "Gemini session closed during initialization.",
      );
    }

    console.log(
      "Gemini Live session ready.",
    );

    return {
      sendAudio(
        base64Audio,
      ) {
        if (
          closed ||
          !opened ||
          !session ||
          !base64Audio
        ) {
          return;
        }

        try {
          session.sendRealtimeInput({
            audio: {
              data:
                base64Audio,

              mimeType:
                "audio/pcm;rate=16000",
            },
          });
        } catch (
          error
        ) {
          console.error(
            "Failed to send audio to Gemini:",
            error,
          );

          onError?.(
            error,
          );
        }
      },

      sendText(
        text,
      ) {
        if (
          closed ||
          !opened ||
          !session ||
          !text
        ) {
          return;
        }

        try {
          session.sendRealtimeInput({
            text,
          });
        } catch (
          error
        ) {
          console.error(
            "Failed to send text to Gemini:",
            error,
          );

          onError?.(
            error,
          );
        }
      },

      isOpen() {
        return (
          opened &&
          !closed
        );
      },

      isClosed() {
        return closed;
      },

      close() {
        if (closed) {
          return;
        }

        closed =
          true;

        opened =
          false;

        responseActive =
          false;

        // Finalize any pending transcripts
        finalizeTranscripts();

        try {
          session?.close();
        } catch (
          error
        ) {
          console.error(
            "Error closing Gemini session:",
            error,
          );
        }
      },
    };
  } catch (
    error
  ) {
    closed =
      true;

    opened =
      false;

    try {
      session?.close();
    } catch {}

    console.error(
      "Failed to create Gemini Live session:",
      error,
    );

    throw error;
  }
}

module.exports = {
  createGeminiLiveSession,
};