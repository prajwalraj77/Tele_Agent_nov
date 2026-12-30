// ============================================================
// EXOTEL CALL
// ============================================================
// Manages call context, Voice Agent lifecycle, and finalization.
// ============================================================

const { randomUUID } = require("crypto");

const { createVoiceAgent } = require("../../agent/voiceAgent");

const {
  getCallContext,
  setCallContext,
  removeCallContext,
} = require("../../services/call/callContext");

const {
  createCall,
  getCallByExternalSid,
} = require("../../services/callService");

const {
  getCustomerContext,
  findCustomerByPhone,
} = require("../../services/customer/customerContext");

const {
  findOrCreateCustomerByPhoneNumber,
} = require("../../services/customerService");

const { finalizeCall } = require("../../services/call/callFinalizer");

const {
  addTranscript,
  clearTranscript,
} = require("../../services/call/callTranscript");

const { callMonitor } = require("../../services/call/monitor");

const { getExotelCallSid, getExotelPhoneNumber } = require("./exotelClient");

const VALID_OUTCOMES = [
  "normal",
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "no_response",
  "call_completed",
];

function createExotelCallManager({
  state,
  url,
  audio,
  client,
  onCustomerActivity,
  onResponseComplete,
  onCallClosureRequested,
  activateGreetingProtection,
}) {
  // Gets the temporary call context.
  function ensureCallContext(data = null) {
    if (!state.callSid) {
      state.callSid = getExotelCallSid(data, url);
    }

    if (state.callSid && !state.callContext) {
      state.callContext = getCallContext(state.callSid);
    }

    if (!state.internalCallId && state.callContext?.callId) {
      state.internalCallId = state.callContext.callId;
    }

    return state.callContext;
  }

  // Loads customer context and creates the Call record.
  async function hydrateCallContext(data = null) {
    ensureCallContext(data);

    if (state.callContext || !state.callSid) {
      return state.callContext;
    }

    if (state.callContextPromise) {
      return state.callContextPromise;
    }

    console.log(
      `[TIMING] hydrate_call_context_start ${Date.now()} callSid=${state.callSid}`,
    );

    state.callContextPromise = (async () => {
      try {
        const existingCall = await getCallByExternalSid(state.callSid);

        const phoneNumber =
          existingCall?.phoneNumber || getExotelPhoneNumber(data, url);

        // ----------------------------------------------------------
        // INBOUND CUSTOMER CREATION / LINKING
        // ----------------------------------------------------------
        // For inbound calls with a valid phone number, find or create
        // a Customer record so post-call analysis can be projected to
        // the Customer document. Outbound calls pass their own customerId.
        let customerId = null;
        let customerName = null;
        let firstName = null;
        let previousSummary = null;
        let customerExists = false;
        let doNotCall = false;

        if (phoneNumber) {
          const customerContext = await getCustomerContext(phoneNumber);

          if (customerContext.customerExists && customerContext.customerId) {
            // Existing customer — reuse.
            customerId = customerContext.customerId;
            customerName = customerContext.customerName;
            firstName = customerContext.firstName;
            previousSummary = customerContext.previousSummary;
            customerExists = true;
            doNotCall = customerContext.doNotCall === true;
          } else {
            // New inbound caller — create a Customer record.
            // Use findOrCreateCustomerByPhoneNumber to handle duplicate-key
            // races safely (two concurrent inbound calls for the same new
            // number: only one creates, the other retrieves).
            if (!existingCall) {
              try {
                const result = await findOrCreateCustomerByPhoneNumber({
                  phoneNumber,
                  name: null,
                  source: "call",
                });

                customerId = result.customer.customerId;
                customerName = result.customer.name || null;
                firstName = customerName
                  ? customerName.trim().split(/\s+/)[0]
                  : null;
                previousSummary = null;
                customerExists = true;
                doNotCall = false;
              } catch (createError) {
                // Duplicate-key race: another request created the same
                // customer. Retrieve it instead of failing.
                const existingCustomer =
                  await findCustomerByPhone(phoneNumber);

                if (existingCustomer) {
                  customerId = existingCustomer.customerId;
                  customerName = existingCustomer.name || null;
                  firstName = customerName
                    ? customerName.trim().split(/\s+/)[0]
                    : null;
                  previousSummary =
                    existingCustomer.conversationSummary ||
                    existingCustomer.latestSummary ||
                    null;
                  customerExists = true;
                  doNotCall = false;
                } else {
                  // Truly invalid/missing number — leave customerId null.
                  console.warn(
                    `Could not create or find customer for ${phoneNumber}:`,
                    createError,
                  );
                }
              }
            }
          }
        }

        const customerContextForContext = {
          customerExists,
          customerId,
          customerName,
          firstName,
          previousSummary,
          conversationRate: null,
          phoneNumber,
          interestStatus: null,
          interestScore: null,
          doNotCall,
          totalCalls: 0,
          totalIncomingCalls: 0,
          totalOutgoingCalls: 0,
          customer: null,
        };

        let call = existingCall;

        if (!call) {
          call = await createCall({
            callId: `CALL_${randomUUID()}`,

            externalCallSid: state.callSid,

            customerId,

            phoneNumber: phoneNumber || null,

            direction: "inbound",

            source: "inbound",

            status: "answered",

            startedAt: new Date(),

            answeredAt: new Date(),

            summary: null,

            language: null,

            interestStatus: null,

            callOutcome: null,

            followUpRequired: false,

            followUpDate: null,

            followUpAt: null,

            callbackStatus: null,

            callbackReason: null,

            nextAction: null,

            summaryStatus: "pending",
          });
        }

        state.callContext = {
          callId: call.callId,

          customerId: customerContextForContext.customerId || call.customerId || null,

          customerName: customerContextForContext.customerName || null,

          firstName: customerContextForContext.firstName || null,

          previousSummary: customerContextForContext.previousSummary || null,

          customerExists: Boolean(customerContextForContext.customerExists),

          direction: call.direction,

          phoneNumber:
            customerContextForContext.phoneNumber ||
            call.phoneNumber ||
            phoneNumber ||
            null,
        };

        state.internalCallId = state.callContext.callId;

        setCallContext(state.callSid, state.callContext);

        console.log("Call context hydrated from Exotel event:", state.callSid);

        console.log(
          `[TIMING] hydrate_call_context_end ${Date.now()} callSid=${state.callSid}`,
        );

        return state.callContext;
      } finally {
        state.callContextPromise = null;
      }
    })();

    return state.callContextPromise;
  }

  // Creates one Voice Agent for the active call.
  async function ensureVoiceAgent(data = null) {
    if (state.callFinalized) {
      return null;
    }

    // If initialization already failed, do not retry on every audio chunk.
    if (state.voiceAgentFailed) {
      return null;
    }

    if (state.voiceAgent) {
      return state.voiceAgent;
    }

    if (state.voiceAgentPromise) {
      return state.voiceAgentPromise;
    }

    state.voiceAgentPromise = (async () => {
      try {
        // Start hydrating call context in parallel - don't block on it
        const hydrationPromise = hydrateCallContext(data);

        // We can start creating the voice agent once we have minimal context
        // Wait for minimal context (callSid) but don't block on full hydration
        try {
          await Promise.race([
            hydrationPromise,
            new Promise((resolve) => setTimeout(resolve, 100)), // Brief wait for minimal context
          ]);
        } catch (raceError) {
          // If hydrationPromise rejects, raceError is the rejection reason
          console.error("Hydration failed during race:", raceError);
          throw raceError;
        }

        if (
          state.callFinalized ||
          state.finalizingCall ||
          state.callClosureRequested
        ) {
          return null;
        }

        if (!state.callSid || !state.callContext) {
          // Wait a bit more for context if needed
          try {
            await hydrationPromise;
          } catch (hydrationError) {
            console.error(
              "Hydration failed during extended wait:",
              hydrationError,
            );
            throw hydrationError;
          }

          if (!state.callSid || !state.callContext) {
            console.log(
              "Voice Agent creation delayed: call context not ready.",
            );
            return null;
          }
        }

        console.log("");
        console.log("=================================");
        console.log("CREATING VOICE AGENT");
        console.log("=================================");

        console.log("Call SID:", state.callSid);

        console.log("Internal Call ID:", state.callContext.callId);

        console.log("Customer exists:", state.callContext.customerExists);

        console.log("Customer name:", state.callContext.customerName);

        console.log(
          `[TIMING] create_voice_agent_start ${Date.now()} callSid=${state.callSid}`,
        );

        const agent = await createVoiceAgent({
          callId: state.callContext.callId,
          callSid: state.callSid,
          customerExists: Boolean(state.callContext.customerExists),
          customerName: state.callContext.customerName || null,

          firstName: state.callContext.firstName || null,

          previousSummary: state.callContext.previousSummary || null,

          direction: state.callContext.direction,

          onAudio: (audioData) => {
            if (state.callFinalized || !state.geminiAudioEnabled) {
              return;
            }

            if (!audioData) {
              return;
            }

            if (state.firstGeminiAudioAt === null) {
              state.firstGeminiAudioAt = Date.now();

              console.log(
                `First Gemini audio after:`,
                state.firstGeminiAudioAt - state.exotelStartReceivedAt,
                `ms callSid=${state.callSid}`,
              );

              // Activate greeting protection when first AI audio is generated
              activateGreetingProtection();
            }

            audio.queueAudioForExotel(audioData, state.responseGeneration);

            if (
              state.firstGeminiAudioAt !== null &&
              !state.firstAudioQueuedForExotel
            ) {
              state.firstAudioQueuedForExotel = Date.now();

              console.log(
                `First AI audio queued for Exotel after:`,
                state.firstAudioQueuedForExotel - state.exotelStartReceivedAt,
                `ms callSid=${state.callSid}`,
              );
            }
          },

          onTranscript: (transcript) => {
            if (state.callFinalized) {
              return;
            }

            addTranscript(state.conversation, transcript);

            if (transcript?.type === "user") {
              onCustomerActivity?.();
            }

            // Only log completed, interrupted, or incomplete transcripts (not interim)
            if (transcript?.text && transcript.status !== "interim") {
              // Transcript is logged by geminiLive.js with proper formatting
              // console.log(`[${elapsed}] ${label} ${status}: ${transcript.text}`);
            }
          },

          onInterrupted: () => {
            if (state.callFinalized) {
              return;
            }

            // Ignore LOCAL interruptions during greeting protection period (startup noise protection).
            // Genuine server-side interruptions (Gemini serverContent.interrupted) are still processed.
            // The onInterrupted callback is only invoked by the voice agent for genuine server-side interruptions.
            if (state.greetingProtectionActive) {
              console.log(
                "[INTERRUPTION] Genuine server-side interruption during greeting protection - processing",
              );
            }

            state.audioGeneration++;

            state.responseGeneration = state.audioGeneration;

            audio.clearLocalAudio();

            client.clearExotelAudio();
          },

          onResponseStart: () => {
            if (state.callFinalized) {
              return;
            }

            state.responseGeneration = state.audioGeneration;

            console.log(
              "Gemini response started. Generation:",
              state.responseGeneration,
            );
          },

          onResponseComplete: () => {
            if (state.callFinalized) {
              return;
            }

            audio.flushPartialOutputAudio();

            console.log("Gemini response completed.");

            onResponseComplete?.();
          },

          onEndCall: ({ reason } = {}) => {
            if (state.callFinalized || state.finalizingCall) {
              return;
            }

            const validReason = VALID_OUTCOMES.includes(reason)
              ? reason
              : "normal";

            if (validReason === "normal") {
              return;
            }

            if (validReason === "call_completed") {
              state.callOutcome = "normal";
              state.callClosureRequested = true;

              console.log("");
              console.log("=================================");
              console.log("INTENTIONAL CALL CLOSURE REQUESTED");
              console.log("=================================");
              console.log("Outcome:", "call_completed (normal)");

              onCustomerActivity?.();
              onCallClosureRequested?.("normal");

              return;
            }

            state.callOutcome = validReason;

            state.callClosureRequested = true;

            console.log("");
            console.log("=================================");
            console.log("INTENTIONAL CALL CLOSURE REQUESTED");
            console.log("=================================");
            console.log("Outcome:", validReason);

            onCustomerActivity?.();

            onCallClosureRequested?.(validReason);
          },

          onError: (error) => {
            console.error("Voice Agent error:", error);
          },

          onClose: () => {
            console.log("Voice Agent session closed.");

            if (!state.callFinalized) {
              state.voiceAgent = null;
            }
          },
        });

        if (state.callFinalized || state.finalizingCall) {
          agent?.close();

          return null;
        }

        state.voiceAgent = agent;

        console.log(
          `[TIMING] create_voice_agent_end ${Date.now()} callSid=${state.callSid}`,
        );

        console.log("=================================");

        console.log("VOICE AGENT READY");

        console.log("=================================");

        // Ensure hydration completes (for consistency)
        await hydrationPromise;

        while (state.pendingCustomerAudio.length > 0 && !state.callFinalized) {
          const pendingAudio = state.pendingCustomerAudio.shift();

          if (pendingAudio && state.voiceAgent) {
            state.voiceAgent.sendAudio(pendingAudio);
          }
        }

        return state.voiceAgent;
      } catch (error) {
        console.error("Failed to create Voice Agent:", error);

        state.voiceAgent = null;
        state.voiceAgentFailed = true;

        throw error;
      } finally {
        state.voiceAgentPromise = null;
      }
    })();

    return state.voiceAgentPromise;
  }

  // Module-level variables for finalization concurrency control
  let finalizationPromise = null;
  let finalizationResult = null;

  // Finalizes the current call.
  async function finalizeCurrentCall(reason) {
    // A successful finalization is permanent.
    if (state.callFinalized) {
      return finalizationResult;
    }

    // Concurrent callers share the same in-progress operation.
    if (finalizationPromise) {
      return finalizationPromise;
    }

    state.finalizingCall = true;

    // Close the voice agent before call finalization so that any buffered
    // greeting audio cannot be flushed into Gemini after the call ends.
    if (state.voiceAgent) {
      state.voiceAgent.close();
      state.voiceAgent = null;
    }

    // Defer execution so the shared promise is assigned before
    // the finalization work begins.
    finalizationPromise = Promise.resolve().then(async () => {
      try {
        await hydrateCallContext();

        if (!state.internalCallId && !state.callSid) {
          throw new Error("Cannot finalize call: missing call identifiers");
        }

        const result = await finalizeCall({
          callId: state.internalCallId,
          externalCallSid: state.callSid,
          phoneNumber: state.callContext?.phoneNumber || null,
          conversation: state.conversation,
          reason: reason || "stop",
          callOutcome: state.callOutcome || "normal",
        });

        // Mark finalized only after finalizeCall succeeds.
        // Explicitly reject null/undefined results - they indicate failure.
        if (result === null || result === undefined) {
          throw new Error(
            "Call finalization failed: finalizeCall returned null/undefined",
          );
        }
        finalizationResult = result;
        state.callFinalized = true;

        // Emit call.completed monitoring event
        if (callMonitor && state.callSid) {
          callMonitor.callCompleted(state.callSid, {
            durationMs: state.callStartedAt
              ? Date.now() - state.callStartedAt
              : null,
            customerUtteranceCount: state.customerUtterances || 0,
            aiResponseCount: state.aiResponses || 0,
            interruptionCount: state.interruptions || 0,
            inputTokens: state.inputTokens || 0,
            outputTokens: state.outputTokens || 0,
            totalTokens: state.totalTokens || 0,
            fastestResponse: state.fastestResponse || null,
            slowestResponse: state.slowestResponse || null,
            finalCallStatus: state.callOutcome || "completed",
            transcriptPersistence: "completed",
            analysisStatus: "completed",
          });
        }

        // Successful-persistence cleanup only.
        // Each cleanup operation protected independently so one failure
        // does not prevent the others from executing.
        try {
          clearTranscript(state.conversation);
        } catch (cleanupError) {
          console.error(
            "Failed to clear transcript after successful finalization:",
            cleanupError,
          );
        }

        try {
          audio.clearLocalAudio();
        } catch (cleanupError) {
          console.error(
            "Failed to clear local audio after successful finalization:",
            cleanupError,
          );
        }

        try {
          if (state.callSid) {
            removeCallContext(state.callSid);
          }
        } catch (cleanupError) {
          console.error(
            "Failed to remove call context after successful finalization:",
            cleanupError,
          );
        }

        return finalizationResult;
      } catch (error) {
        // On failure, reset to allow retry.
        state.callFinalized = false;
        finalizationResult = null;

        // Emit call.completed with failed status
        if (callMonitor && state.callSid) {
          callMonitor.callCompleted(state.callSid, {
            durationMs: state.callStartedAt
              ? Date.now() - state.callStartedAt
              : null,
            customerUtteranceCount: state.customerUtterances || 0,
            aiResponseCount: state.aiResponses || 0,
            interruptionCount: state.interruptions || 0,
            inputTokens: state.inputTokens || 0,
            outputTokens: state.outputTokens || 0,
            totalTokens: state.totalTokens || 0,
            fastestResponse: state.fastestResponse || null,
            slowestResponse: state.slowestResponse || null,
            finalCallStatus: "failed",
            transcriptPersistence: "unknown",
            analysisStatus: "failed",
            error: error.message,
          });
        }

        throw error;
      } finally {
        state.finalizingCall = false;
      }
    });

    try {
      return await finalizationPromise;
    } finally {
      // Clear the shared promise after it settles.
      finalizationPromise = null;
    }
  } // Closes finalizeCurrentCall()

  return {
    ensureCallContext,
    hydrateCallContext,
    ensureVoiceAgent,
    finalizeCurrentCall,
  };
} // Closes createExotelCallManager()

module.exports = {
  createExotelCallManager,
};
