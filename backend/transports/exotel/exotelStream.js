// ============================================================
// EXOTEL STREAM
// ============================================================
// Main Exotel WebSocket entry point.
// ============================================================

const {
  createTranscript,
} = require("../../services/call/callTranscript");

const {
  updateCall,
  updateCallByExternalSid,
} = require("../../services/callService");

const {
  getExotelCallSid,
  createExotelClient,
} = require("./exotelClient");

const {
  createExotelAudio,
} = require("./exotelAudio");

const {
  createExotelCallManager,
} = require("./exotelCall");

const {
  getCallContext,
} = require("../../services/call/callContext");

const {
  callMonitor,
} = require("../../services/call/monitor");

const {
  buildNoResponseReminderPrompt,
} = require("../../services/gemini/geminiPrompts");

const VALID_CLOSURE_OUTCOMES = [
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "call_completed",
];

// ============================================================
// EXOTEL INPUT ENCODING RESOLUTION
// ============================================================
// Resolves the actual audio codec from Exotel media_format metadata.
// Exotel's media_format.encoding is the TRANSPORT encoding (e.g., "base64"),
// NOT the audio codec. The actual audio codec must be resolved from explicit
// codec fields in media_format or from EXOTEL_INPUT_ENCODING environment variable.
// Sample rate is logged for diagnostics but does NOT determine the codec.
// Returns one of: "pcm16", "mulaw", "alaw", or null if indeterminate.
function resolveInputEncoding(mediaFormat) {
  if (!mediaFormat) {
    return null;
  }

  // 1. Check explicit codec fields in media_format (Exotel-specific fields)
  // Common Exotel media_format fields that might contain the actual codec:
  // - codec, codec_name, audio_codec, audio_format, format
  const codecFields = [
    'codec',
    'codec_name',
    'audio_codec',
    'audio_format',
    'format',
    'audio_type',
  ];

  for (const field of codecFields) {
    const value = mediaFormat[field];
    if (value) {
      const normalized = normalizeCodec(value);
      if (normalized) {
        console.log(
          `[AUDIO CODEC] Resolved input encoding from media_format.${field}:`,
          normalized,
        );
        return normalized;
      }
    }
  }

  // 2. Check if encoding field contains actual codec (not transport encoding)
  // Some Exotel configurations might put the actual codec in encoding field
  if (mediaFormat.encoding) {
    const normalized = normalizeCodec(mediaFormat.encoding);
    if (normalized && normalized !== 'base64') {
      console.log(
        `[AUDIO CODEC] Resolved input encoding from media_format.encoding:`,
        normalized,
      );
      return normalized;
    }
    if (mediaFormat.encoding.toLowerCase() === 'base64') {
      console.log(
        `[AUDIO CODEC] media_format.encoding is "base64" (transport encoding), not audio codec`,
      );
    }
  }

  // 3. No explicit codec in metadata — check EXOTEL_INPUT_ENCODING env var
  // This is handled by setInputEncoding() which checks EXPLICIT_INPUT_ENCODING
  // before calling resolveInputEncoding. If we reach here, no explicit codec
  // was found in metadata.

  // No reliable codec could be determined from metadata
  console.log(
    `[AUDIO CODEC] WARNING: Could not determine audio codec from media_format. ` +
    `Set EXOTEL_INPUT_ENCODING=pcm16|mulaw|alaw to configure explicitly.`
  );
  return null;
}

// Normalize codec string from Exotel media_format metadata.
function normalizeCodec(encoding) {
  if (!encoding) {
    return null;
  }
  const e = String(encoding).toLowerCase().replace(/[_-]/g, '');
  if (e === 'mulaw' || e === 'g711mulaw' || e === 'g711ulaw' || e === 'ulaw') {
    return 'mulaw';
  }
  if (e === 'alaw' || e === 'g711alaw') {
    return 'alaw';
  }
  if (e === 'pcm16' || e === 'linear16' || e === 'l16') {
    return 'pcm16';
  }
  // base64 is transport encoding, not audio codec
  if (e === 'base64') {
    return null;
  }
  return null;
}

// Handles one Exotel WebSocket connection.
async function handleExotelConnection(
  ws,
  request,
) {
  const url = new URL(
    request.url,
    `http://${request.headers.host}`,
  );

  console.log("");
  console.log(
    "=================================",
  );
  console.log(
    "EXOTEL WEBSOCKET CONNECTED",
  );
  console.log(
    "=================================",
  );

  const state = {
    voiceAgent: null,
    voiceAgentPromise: null,

    callContextPromise: null,

    streamSid: null,

    callSid:
      getExotelCallSid(
        null,
        url,
      ),

    callContext: null,
    internalCallId: null,

    callFinalized: false,
    finalizingCall: false,

    callOutcome: null,
    callClosureRequested: false,

    conversation:
      createTranscript(),

    outputPcmBuffer:
      Buffer.alloc(0),

    pendingAudio: [],
    audioQueue: [],

    audioPlaybackTimer: null,

    totalQueuedBytes: 0,
    audioChunksSent: 0,

    // Aggregated audio diagnostics (replaces per-chunk logging).
    audioDiagnostics: {
      chunksReceived: 0,
      bytesReceived: 0,
      chunksForwarded: 0,
      lastLogTime: 0,
    },

    aiCurrentlySpeaking: false,

    geminiAudioEnabled: true,

    exotelSampleRate: 16000,

    MIN_EXOTEL_CHUNK_BYTES: 3200,

    chunkSize: 3200,

    playbackChunkDurationMs: 100,

    geminiToExotelResampler: null,

    inputAudioProcessor: null,

    pendingCustomerAudio: [],

    SPEECH_RMS_THRESHOLD: 0.07,

    REQUIRED_SPEECH_FRAMES: 2,

    INTERRUPTION_COOLDOWN_MS: 700,

    CUSTOMER_SPEECH_COOLDOWN_MS: 700,

    speechFrameCount: 0,

    lastCustomerSpeechDetectionTime: 0,

    lastInterruptionTime: 0,

    interruptionTriggered: false,

    audioGeneration: 0,

    responseGeneration: 0,

    callStartedAt: Date.now(),

    customerUtterances: 0,
    aiResponses: 0,
    interruptions: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    fastestResponse: null,
    slowestResponse: null,

    callStartedAt:
      Date.now(),

    firstCustomerAudioAt:
      null,

    firstGeminiAudioAt:
      null,

    firstExotelAudioAt:
      null,

    firstAudioQueuedForExotel:
      null,

    firstAudioSendInvoked:
      null,

    exotelWebsocketConnectedAt:
      null,

    exotelStartReceivedAt:
      null,

    lastCustomerAudioChunkAt:
      null,

    noResponseTimer:
      null,

    noResponseActive:
      false,

    noResponseStartedAt:
      null,

    noResponseReminderCount:
      0,

    lastNoResponseReminder:
      null,

    noResponseSequenceId:
      0,

    noResponseDisconnecting:
      false,

    intentionalClosureTimer:
      null,

    intentionalClosureSequenceId:
      0,

    intentionalClosureDisconnecting:
      false,

    NO_RESPONSE_REMINDER_MS:
      5000,

    NO_RESPONSE_REMINDER_COUNT:
      3,

    NO_RESPONSE_DISCONNECT_MS:
      18000,

    INTENTIONAL_CLOSURE_DELAY_MS:
      2000,

    INTENTIONAL_CLOSURE_FALLBACK_MS:
      7000,

    // Greeting protection - prevents false interruptions during initial AI greeting
    greetingProtectionActive: false,
    greetingProtectionTimeout: null,
    GREETING_PROTECTION_DURATION_MS: 3000, // 3 seconds protection after greeting starts
  };

  state.callContext =
    state.callSid
      ? getCallContext(
          state.callSid,
        )
      : null;

  state.internalCallId =
    state.callContext?.callId ||
    null;

  function clearNoResponseTimer() {
    if (state.noResponseTimer) {
      clearTimeout(
        state.noResponseTimer,
      );

      state.noResponseTimer =
        null;
    }
  }

  function stopNoResponseMonitoring() {
    state.noResponseSequenceId++;

    clearNoResponseTimer();

    state.noResponseActive =
      false;

    state.noResponseStartedAt =
      null;

    state.noResponseReminderCount =
      0;

    state.lastNoResponseReminder =
      null;
  }

  function clearIntentionalClosureTimer() {
    if (
      state.intentionalClosureTimer
    ) {
      clearTimeout(
        state.intentionalClosureTimer,
      );

      state.intentionalClosureTimer =
        null;
    }
  }

  async function disconnectForNoResponse() {
    if (
      state.noResponseDisconnecting ||
      state.callFinalized ||
      state.callClosureRequested
    ) {
      return;
    }

    state.noResponseDisconnecting =
      true;

    state.callOutcome =
      "no_response";

    console.log("");
    console.log(
      "=================================",
    );
    console.log(
      "CUSTOMER NO RESPONSE - DISCONNECTING",
    );
    console.log(
      "=================================",
    );

    cleanupGreetingProtection();
    stopNoResponseMonitoring();

    state.geminiAudioEnabled =
      false;

    audio.clearLocalAudio();

    if (state.voiceAgent) {
      state.voiceAgent.close();
      state.voiceAgent = null;
    }

    state.voiceAgentPromise = null;
    state.voiceAgentFailed = false;

    try {
      if (
        ws.readyState === ws.OPEN ||
        ws.readyState ===
          ws.CONNECTING
      ) {
        ws.close(
          1000,
          "Customer no response",
        );
      }
    } catch (error) {
      console.error(
        "Failed to close Exotel WebSocket:",
        error,
      );
    }

    await callManager.finalizeCurrentCall(
      "customer_no_response",
    ).catch((finalizeError) => {
      console.error(
        "Failed to finalize call after no-response timeout:",
        finalizeError,
        "callSid:",
        state.callSid,
        "internalCallId:",
        state.internalCallId,
      );
    });
  }

  function sendNoResponseReminder() {
    if (
      state.callFinalized ||
      state.callClosureRequested ||
      !state.voiceAgent
    ) {
      return;
    }

    const firstName =
      state.callContext?.firstName ||
      null;

    const reminderNumber =
      state.noResponseReminderCount;

    const prompt =
      buildNoResponseReminderPrompt({
        firstName,
        reminderNumber,
      });

    console.log(
      "Sending no-response reminder:",
      reminderNumber,
    );

    state.voiceAgent.sendText(
      prompt,
    );
  }

  function scheduleNoResponseCheck(
    sequenceId,
  ) {
    clearNoResponseTimer();

    if (
      !state.noResponseActive ||
      state.callFinalized ||
      state.callClosureRequested ||
      sequenceId !==
        state.noResponseSequenceId
    ) {
      return;
    }

    const elapsed =
      Date.now() -
      state.noResponseStartedAt;

    if (
      elapsed >=
      state.NO_RESPONSE_DISCONNECT_MS
    ) {
      disconnectForNoResponse().catch(
        (error) => {
          console.error(
            "Failed to disconnect no-response call:",
            error,
          );
        },
      );

      return;
    }

    if (
      state.noResponseReminderCount <
      state.NO_RESPONSE_REMINDER_COUNT
    ) {
      const nextReminderTime =
        state.NO_RESPONSE_REMINDER_MS *
        (
          state.noResponseReminderCount +
          1
        );

      if (
        elapsed >=
        nextReminderTime
      ) {
        state.noResponseReminderCount++;

        sendNoResponseReminder();
      }
    }

    let nextTarget =
      state.NO_RESPONSE_DISCONNECT_MS;

    if (
      state.noResponseReminderCount <
      state.NO_RESPONSE_REMINDER_COUNT
    ) {
      nextTarget =
        state.NO_RESPONSE_REMINDER_MS *
        (
          state.noResponseReminderCount +
          1
        );
    }

    const delay =
      Math.max(
        100,
        nextTarget - elapsed,
      );

    state.noResponseTimer =
      setTimeout(
        () =>
          scheduleNoResponseCheck(
            sequenceId,
          ),
        delay,
      );
  }

  function activateGreetingProtection() {
    if (state.greetingProtectionActive) {
      return;
    }

    state.greetingProtectionActive = true;

    if (state.greetingProtectionTimeout) {
      clearTimeout(state.greetingProtectionTimeout);
    }

    state.greetingProtectionTimeout = setTimeout(() => {
      state.greetingProtectionActive = false;
      state.greetingProtectionTimeout = null;
      console.log("[GREETING PROTECTION] Protection period ended");
    }, state.GREETING_PROTECTION_DURATION_MS);

    console.log(
      `[GREETING PROTECTION] Activated for ${state.GREETING_PROTECTION_DURATION_MS}ms`,
    );
  }

  // Clean up greeting protection timer to prevent state modification after call termination
  function cleanupGreetingProtection() {
    if (state.greetingProtectionTimeout) {
      clearTimeout(state.greetingProtectionTimeout);
      state.greetingProtectionTimeout = null;
    }
    state.greetingProtectionActive = false;
  }

  function startNoResponseMonitoring() {
    if (
      state.callFinalized ||
      state.noResponseDisconnecting ||
      state.callClosureRequested
    ) {
      return;
    }

    if (state.noResponseActive) {
      return;
    }

    stopNoResponseMonitoring();

    state.noResponseActive =
      true;

    state.noResponseStartedAt =
      Date.now();

    state.noResponseReminderCount =
      0;

    state.lastNoResponseReminder =
      null;

    const sequenceId =
      state.noResponseSequenceId;

    scheduleNoResponseCheck(
      sequenceId,
    );
  }

  function registerCustomerActivity() {
    if (
      state.callFinalized ||
      state.noResponseDisconnecting
    ) {
      return;
    }

    if (state.callClosureRequested) {
      return;
    }

    if (state.noResponseActive) {
      console.log(
        "Customer activity detected. Resetting no-response timer.",
      );
    }

    stopNoResponseMonitoring();
  }

  function handleCallClosureRequested(
    outcome,
  ) {
    if (
      state.callFinalized ||
      state.finalizingCall
    ) {
      return;
    }

    if (
      !VALID_CLOSURE_OUTCOMES.includes(
        outcome,
      )
    ) {
      return;
    }

    state.callOutcome =
      outcome;

    state.callClosureRequested =
      true;

    stopNoResponseMonitoring();

    clearIntentionalClosureTimer();

    console.log("");
    console.log(
      "=================================",
    );
    console.log(
      "INTENTIONAL CALL CLOSURE",
    );
    console.log(
      "=================================",
    );
    console.log(
      "Outcome:",
      outcome,
    );

    scheduleIntentionalClosureFallback();
  }

  function scheduleIntentionalClosureFallback() {
    clearIntentionalClosureTimer();

    const sequenceId =
      ++state.intentionalClosureSequenceId;

    state.intentionalClosureTimer =
      setTimeout(
        () => {
          if (
            state.callFinalized ||
            !state.callClosureRequested ||
            sequenceId !==
              state.intentionalClosureSequenceId
          ) {
            return;
          }

          disconnectAfterIntentionalClosure().catch(
            (error) => {
              console.error(
                "Failed intentional closure:",
                error,
              );
            },
          );
        },
        state.INTENTIONAL_CLOSURE_FALLBACK_MS,
      );
  }

  async function disconnectAfterIntentionalClosure() {
    if (
      state.intentionalClosureDisconnecting ||
      state.callFinalized ||
      !state.callClosureRequested
    ) {
      return;
    }

    state.intentionalClosureDisconnecting =
      true;

    cleanupGreetingProtection();
    clearIntentionalClosureTimer();

    stopNoResponseMonitoring();

    console.log("");
    console.log(
      "=================================",
    );
    console.log(
      "INTENTIONAL CALL CLOSURE - DISCONNECTING",
    );
    console.log(
      "=================================",
    );

    state.geminiAudioEnabled =
      false;

    if (state.voiceAgent) {
      state.voiceAgent.close();
      state.voiceAgent = null;
    }

    state.voiceAgentPromise = null;
    state.voiceAgentFailed = false;

    audio.clearLocalAudio();

    try {
      if (
        ws.readyState === ws.OPEN ||
        ws.readyState ===
          ws.CONNECTING
      ) {
        ws.close(
          1000,
          "Intentional call closure",
        );
      }
    } catch (error) {
      console.error(
        "Failed to close Exotel WebSocket:",
        error,
      );
    }

    await callManager.finalizeCurrentCall(
      state.callOutcome ||
        "normal",
    ).catch((finalizeError) => {
      console.error(
        "Failed to finalize call after closure request:",
        finalizeError,
        "callSid:",
        state.callSid,
        "internalCallId:",
        state.internalCallId,
      );
    });
  }

  function handleResponseComplete() {
    if (
      state.callFinalized
    ) {
      return;
    }

    if (
      state.callClosureRequested
    ) {
      clearIntentionalClosureTimer();

      state.intentionalClosureTimer =
        setTimeout(
          () => {
            disconnectAfterIntentionalClosure().catch(
              (error) => {
                console.error(
                  "Failed intentional response closure:",
                  error,
                );
              },
            );
          },
          state.INTENTIONAL_CLOSURE_DELAY_MS,
        );

      return;
    }

    startNoResponseMonitoring();
  }

  const client =
    createExotelClient(
      ws,
      state,
    );

  const audio =
    createExotelAudio(
      ws,
      state,
      client,
      {
        onCustomerSpeech:
          registerCustomerActivity,
      },
    );

  state.geminiToExotelResampler =
    new audio.StreamingPcm16Resampler(
      24000,
      state.exotelSampleRate,
    );

  const callManager =
    createExotelCallManager({
      state,
      url,
      audio,
      client,

      onCustomerActivity:
        registerCustomerActivity,

      onResponseComplete:
        handleResponseComplete,

      onCallClosureRequested:
        handleCallClosureRequested,
      
      activateGreetingProtection,
    });

  ws.on(
    "message",
    async (message) => {
      try {
        if (
          state.callFinalized &&
          state.finalizingCall
        ) {
          return;
        }

        const data =
          JSON.parse(
            message.toString(),
          );

        const eventType =
          data.event;

        if (
          eventType ===
          "connected"
        ) {
          console.log(
            "Exotel WebSocket connected.",
          );

          console.log(`[TIMING] exotel_ws_connected ${Date.now()} callSid=${state.callSid}`);

          state.exotelWebsocketConnectedAt = state.exotelWebsocketConnectedAt || Date.now();
          client.setStreamSid(
            data.stream_sid ||
              data.streamSid ||
              data.connected?.stream_sid ||
              data.connected?.streamSid,
          );

          return;
        }
        if (
          eventType ===
          "start"
        ) {
          const startTime =
            Date.now();

          console.log("");
          console.log(
            "=================================",
          );
          console.log(
            "EXOTEL START EVENT",
          );
          console.log(
            "=================================",
          );

          console.log(`[TIMING] exotel_start_event ${Date.now()} callSid=${state.callSid}`);

          state.exotelStartReceivedAt = state.exotelStartReceivedAt || Date.now();

          client.setStreamSid(
            data.stream_sid ||
              data.streamSid ||
              data.start?.stream_sid ||
              data.start?.streamSid,
          );

          if (
            data.start?.media_format
          ) {
            audio.configureExotelMediaFormat(
              data.start.media_format,
            );

            // Set up input audio processing for Gemini compatibility.
            // Exotel media_format.encoding is the TRANSPORT encoding (e.g., "base64"),
            // NOT the audio codec. We must resolve the actual audio codec.
            const resolvedInputEncoding = resolveInputEncoding(
              data.start.media_format,
            );
            audio.setInputEncoding(resolvedInputEncoding);

            state.inputAudioProcessor =
              audio.createInputAudioProcessor(
                state.exotelSampleRate,
                16000,
              );

            // Log incoming audio format only when encoding is explicitly configured
            if (state.inputEncoding) {
              console.log(
                "Incoming audio encoding:",
                state.inputEncoding,
              );
              console.log(
                "Incoming audio sample rate:",
                state.exotelSampleRate,
                "Hz",
              );
              console.log(
                "Output PCM sample rate:",
                16000,
                "Hz",
              );
              console.log(
                "Input audio resampling:",
                state.exotelSampleRate !== 16000
                  ? "enabled"
                  : "disabled (already 16kHz)",
              );
            }

            // Log raw media_format for diagnostics when encoding is unknown
            if (
              !state.inputEncoding &&
              data.start?.media_format
            ) {
              console.log(
                "[AUDIO FORMAT DIAGNOSTICS]",
                "raw media_format:",
                JSON.stringify(data.start.media_format),
              );
              console.log(
                "[AUDIO FORMAT DIAGNOSTICS]",
                "WARNING: audio codec not confirmed. Exotel media_format.encoding "
                + 'is "' + (data.start.media_format.encoding || 'missing') + '" '
                + '(transport encoding, not audio codec). '
                + "Set EXOTEL_INPUT_ENCODING=pcm16|mulaw|alaw to configure explicitly.",
              );
            }
          }

          await callManager.hydrateCallContext(
            data,
          );

          console.log("Call SID:", state.callSid);
          console.log("Internal Call ID:", state.internalCallId);
          console.log("Customer context:", Boolean(state.callContext));

          // Register call with monitoring service
          if (
            state.callSid &&
            callMonitor
          ) {
            callMonitor.registerCall(state.callSid, {
              callType: "outbound",
              direction: "inbound",
              source: "exotel",
              phoneNumber: state.callContext?.phoneNumber || null,
              customerId: state.callContext?.customerId || null,
              customerName: state.callContext?.customerName || null,
            });
          }

          if (
            state.internalCallId ||
            state.callSid
          ) {
            const updates = {
              status:
                "answered",

              answeredAt:
                new Date(),
            };

            const answeredPromise =
              state.internalCallId
                ? updateCall(
                    state.internalCallId,
                    updates,
                  )
                : updateCallByExternalSid(
                    state.callSid,
                    updates,
                  );

            answeredPromise.catch(
              (error) => {
                console.error(
                  "Failed to mark call answered:",
                  error,
                );
              },
            );
          }

          const agentStart =
            Date.now();

          console.log(
            "Starting Voice Agent...",
          );

          console.log(`[TIMING] ensure_voice_agent_start ${Date.now()} callSid=${state.callSid} source=start`);

          const agent =
            await callManager.ensureVoiceAgent(
              data,
            );

          console.log(`[TIMING] ensure_voice_agent_end ${Date.now()} callSid=${state.callSid} source=start`);

          console.log(
            "Voice Agent ready after:",
            Date.now() -
              agentStart,
            "ms",
          );

          console.log(
            "Total START to Agent ready:",
            Date.now() -
              startTime,
            "ms",
          );

          if (agent) {
            audio.flushPendingAudio();
          }

          return;
        }

        if (
          eventType === "media"
        ) {
          const mediaStreamSid =
            data.stream_sid ||
            data.media?.stream_sid;

          if (mediaStreamSid) {
            client.setStreamSid(
              mediaStreamSid,
            );
          }

          if (
            data.media?.payload
          ) {
            const customerAudio =
              data.media.payload;

            if (
              state.firstCustomerAudioAt ===
              null
            ) {
              state.firstCustomerAudioAt =
                Date.now();

              console.log(
                "First customer audio after:",
                state.firstCustomerAudioAt -
                  state.callStartedAt,
                "ms",
              );
            }

            const rms =
              audio.calculateRmsFromBase64(
                customerAudio,
              );

            audio.handleCustomerSpeech(
              rms,
            );

            // Process incoming audio through the input processor:
            // decode Exotel encoding to PCM16 and resample to 16kHz if needed.
            let geminiAudio = customerAudio;

            if (
              state.inputAudioProcessor &&
              !state.callFinalized &&
              !state.callClosureRequested
            ) {
              const decodedSize = Buffer.from(
                customerAudio,
                "base64",
              ).length;

              const processedAudio =
                state.inputAudioProcessor.process(
                  customerAudio,
                );

              if (processedAudio) {
                geminiAudio = processedAudio;

                const outputSize = Buffer.from(
                  processedAudio,
                  "base64",
                ).length;

                // Track aggregated diagnostics instead of per-chunk logging.
                state.audioDiagnostics.chunksReceived += 1;
                state.audioDiagnostics.bytesReceived += decodedSize;
                state.audioDiagnostics.chunksForwarded += 1;

                const now = Date.now();
                const DEBUG_AUDIO =
                  process.env.DEBUG_AUDIO === "true";

              if (
                DEBUG_AUDIO
              ) {
                const diags = state.audioDiagnostics;
                console.log(
                  "[AUDIO DIAGNOSTICS]",
                  "chunksReceived=",
                  diags.chunksReceived,
                  "bytesReceived=",
                  diags.bytesReceived,
                  "chunksForwarded=",
                  diags.chunksForwarded,
                  "sampleRate=",
                  state.exotelSampleRate,
                  "encoding=",
                  state.inputEncoding || "unknown",
                );

                // Reset counters for next 5-second window.
                diags.chunksReceived = 0;
                diags.bytesReceived = 0;
                diags.chunksForwarded = 0;
                diags.lastLogTime = now;
              }

                state.audioChunksSent++;
              } else {
                console.error(
                  "Failed to process incoming audio chunk; skipping.",
                );
                return;
              }
            }

            if (
              state.callFinalized ||
              state.callClosureRequested
            ) {
              return;
            }

            const agent =
              await callManager.ensureVoiceAgent(
                data,
              );

            if (
              agent &&
              !state.callFinalized
            ) {
              agent.sendAudio(
                geminiAudio,
              );
            } else if (
              !state.callFinalized
            ) {
              state.pendingCustomerAudio.push(
                geminiAudio,
              );
            }

          state.lastCustomerAudioChunkAt = Date.now();
          // customer_last_audio_chunk timing removed - too noisy per packet

        }
          return;
        }

        if (
          eventType === "dtmf"
        ) {
          console.log(
            "Received DTMF:",
            data.dtmf,
          );

          registerCustomerActivity();

          return;
        }

        if (
          eventType === "mark"
        ) {
          return;
        }

        if (
          eventType === "stop"
        ) {
          console.log("");
          console.log(
            "=================================",
          );
          console.log(
            "EXOTEL STOP",
          );
          console.log(
            "=================================",
          );

          stopNoResponseMonitoring();

          clearIntentionalClosureTimer();

          client.setStreamSid(
            data.stream_sid ||
              data.streamSid ||
              data.stop?.stream_sid ||
              data.stop?.streamSid,
          );

          await callManager.hydrateCallContext(
            data,
          );

          console.log(
            "Final Call SID:",
            state.callSid,
          );

          console.log(
            "Final internal Call ID:",
            state.internalCallId,
          );

          console.log(
            "Audio chunks sent:",
            state.audioChunksSent,
          );

          console.log(
            "Queued audio bytes:",
            state.totalQueuedBytes,
          );

          console.log(
            "Stop reason:",
            data.stop?.reason,
          );

          state.geminiAudioEnabled =
            false;

          audio.clearLocalAudio();

          if (state.voiceAgent) {
            state.voiceAgent.close();
            state.voiceAgent = null;
          }

          state.voiceAgentPromise = null;
          state.voiceAgentFailed = false;

          await callManager.finalizeCurrentCall(
            state.callOutcome ||
              (
                data.stop?.reason ===
                "customer_no_response"
                  ? "customer_no_response"
                  : "stop"
              ),
          ).catch((finalizeError) => {
            console.error(
              "Failed to finalize call after stop event:",
              finalizeError,
              "callSid:",
              state.callSid,
              "internalCallId:",
              state.internalCallId,
            );
          });

          return;
        }
      } catch (error) {
        console.error(
          "Invalid Exotel WebSocket message:",
          error,
        );
      }
    },
  );

  ws.on(
    "close",
    async () => {
      console.log(
        "Exotel WebSocket disconnected.",
      );

      state.geminiAudioEnabled =
        false;

      audio.clearLocalAudio();

      cleanupGreetingProtection();
      clearNoResponseTimer();
      clearIntentionalClosureTimer();

      if (
        state.noResponseDisconnecting ||
        state.intentionalClosureDisconnecting ||
        state.callFinalized
      ) {
        return;
      }

      if (state.voiceAgent) {
        state.voiceAgent.close();
        state.voiceAgent = null;
      }

      state.voiceAgentPromise = null;
      state.voiceAgentFailed = false;

      await callManager.finalizeCurrentCall(
        state.callOutcome ||
          "close",
      ).catch((finalizeError) => {
        console.error(
          "Failed to finalize call after WebSocket close:",
          finalizeError,
          "callSid:",
          state.callSid,
          "internalCallId:",
          state.internalCallId,
        );
      });
    },
  );

  ws.on(
    "error",
    (error) => {
      console.error(
        "Exotel WebSocket error:",
        error,
      );

      state.geminiAudioEnabled =
        false;

      audio.clearLocalAudio();

      cleanupGreetingProtection();
      stopNoResponseMonitoring();

      clearIntentionalClosureTimer();

      if (state.voiceAgent) {
        state.voiceAgent.close();
        state.voiceAgent = null;
      }

      state.voiceAgentPromise = null;
      state.voiceAgentFailed = false;

      callManager
        .finalizeCurrentCall(
          "error",
        )
        .catch(
          (finalizeError) => {
            console.error(
              "Failed to finalize errored call:",
              finalizeError,
              "callSid:",
              state.callSid,
              "internalCallId:",
              state.internalCallId,
            );
          },
        );
    },
  );
}

module.exports = {
  handleExotelConnection,
};