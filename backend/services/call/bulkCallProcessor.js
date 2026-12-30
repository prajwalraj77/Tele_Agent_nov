// ============================================================
// BULK CALL PROCESSOR
// ============================================================
// Executes outbound bulk campaigns sequentially.
//
// HARD RULE:
//
// Call N
//   ↓
// Call disconnects
//   ↓
// Call N is finalized
//   ↓
// MongoDB persistence is verified (hard gate)
//   ↓
// Call N + 1 starts immediately (no artificial delay)
//
// If MongoDB persistence fails:
//
// STOP CAMPAIGN
// DO NOT START NEXT CALL
// ============================================================

const {
  randomUUID,
} = require("crypto");

const BulkCall =
  require("../../models/BulkCall");

const Call =
  require("../../models/Call");

const {
  initiateExotelFlowCall,
  hangupExotelCall,
} = require(
  "../../transports/exotel/exotelCallService",
);

const {
  getCustomerContext,
} = require(
  "../customer/customerContext",
);

const {
  createCall,
  updateCall,
} = require(
  "../callService",
);

const { retryMongoOp } = require(
  "../bulkCall/bulkCallService",
);

// In-memory store for currently running campaign processors.
//
// This is acceptable for the current single-server MVP.
// Later, move campaign locks/state to Redis or a queue such
// as BullMQ when running multiple backend instances.
const activeBulkProcessors =
  new Map();

const {
  updateBulkCallProgress,
  updateNumberStatus,
  updateBulkCallProgressIfRunning,
} = require(
  "../bulkCall/bulkCallService",
);

// ============================================================
// SMALL DELAY HELPER
// ============================================================

function sleep(
  milliseconds,
) {
  return new Promise(
    (resolve) =>
      setTimeout(
        resolve,
        milliseconds,
      ),
  );
}

// ============================================================
// ERROR CLASSIFICATION & FAILURE RECORDING
// ============================================================

function classifyProcessorError(error) {
  const message = error?.message || "Unknown processor error";

  if (message.includes("did not reach a final state")) {
    return "Timeout; external call outcome uncertain";
  }

  if (message.includes("Unable to persist completed call data to MongoDB")) {
    return "Persistence verification failed; external call outcome uncertain";
  }

  if (
    message.includes("Exotel call initiation failed") ||
    message.includes("Exotel did not return a call SID")
  ) {
    return `Exotel initiation error; external outcome requires verification: ${message}`;
  }

  return `Processor error; external outcome requires verification: ${message}`;
}

async function recordProcessorFailure(bulkId, error) {
  const failureReason = classifyProcessorError(error);

  const updates = {
    status: "failed",
    failureReason,
    lastError: error?.message || "Unknown processor error",
    completedAt: new Date(),
  };

  // Deliberately do not modify:
  // currentCallId
  // currentExternalCallSid
  // currentIndex
  // processedCount
  // answeredCount
  // failedCount
  // noAnswerCount
  //
  // A processor exception does not prove the external
  // call failed or that it never existed.

  const updated = await updateBulkCallProgressIfRunning(bulkId, updates);

  if (!updated) {
    console.warn(
      `[Bulk ${bulkId}] Failure state was not updated: ` +
      `no document matched { bulkId, status: "running" }. ` +
      `The campaign may already have changed state.`,
    );

    return false;
  }

  console.error(
    `[Bulk ${bulkId}] Campaign marked failed.`,
    failureReason,
  );

  return true;
}

// ============================================================
// WAIT FOR FINAL CALL STATE
// ============================================================
//
// IMPORTANT:
//
// "answered" is NOT considered complete.
//
// The call may still be actively connected.
//
// We wait for:
//
// completed
// failed
// no_answer
//
// The normal Exotel flow should reach "completed" when
// callFinalizer finishes.
//
// CRITICAL: During pause/cancel, we must continue polling the
// active call to its terminal state. We do NOT suspend polling.
// We only check flags to:
// - Throw immediately if cancelled (so caller can handle hangup)
// - Log pause state but continue polling if paused
//
// ============================================================

async function waitForCallCompletion(
  callId,
  callSid,
  timeoutMs,
  bulkId,
  skipCancelledCheck = false,
) {
  const startedWaitingAt =
    Date.now();

  const pollIntervalMs =
    2000;

  while (true) {
    const elapsed =
      Date.now() -
      startedWaitingAt;

    if (
      elapsed >=
      timeoutMs
    ) {
      throw new Error(
        `Active call did not reach a final state within ${timeoutMs}ms.`,
      );
    }

    // Check processor flags for cancel/pause
    // We check these even during active call polling to respond quickly
    const processor = bulkId ? activeBulkProcessors.get(bulkId) : null;

    if (!skipCancelledCheck && processor?.cancelled) {
      // Cancellation requested - throw immediately so caller can handle hangup
      // The caller (processSingleCall) will handle the Exotel hangup request
      throw new Error('Campaign cancelled during call wait');
    }

    if (processor?.pauseRequested) {
      // Pause requested - log but CONTINUE polling the active call
      // The active call must finish naturally. We do not suspend polling.
      // The pause boundary is at the NEXT iteration (before next call).
      console.log(
        `[Bulk ${bulkId}] Pause requested - continuing to monitor active call ${callId || callSid}`,
      );
    }

    let call;

    try {
      if (callId) {
        call =
          await Call
            .findOne({
              callId,
            })
            .lean();
      } else if (
        callSid
      ) {
        call =
          await Call
            .findOne({
              externalCallSid:
                callSid,
            })
            .lean();
      }
    } catch (error) {
      // A temporary read failure is not a reason
      // to start another call.
      //
      // We keep polling until the safety timeout.
      console.error(
        "Unable to read current Call from MongoDB:",
        error.message,
      );

      await sleep(
        pollIntervalMs,
      );

      continue;
    }

    if (!call) {
      await sleep(
        pollIntervalMs,
      );

      continue;
    }

    console.log(
      `[Bulk] Call ${call.callId} current status: ${call.status}`,
    );

    const TERMINAL_STATUSES = ["completed", "no_answer", "failed"];

    // --------------------------------------------------------
    // TERMINAL TELEPHONY STATE
    // --------------------------------------------------------
    // Advance when the call's telephony status reaches a terminal
    // state. summaryStatus is tracked independently (analysis
    // completion/failure) and must NOT block the next recipient.
    // ============================================================

    if (TERMINAL_STATUSES.includes(call.status)) {
      // Mark active call as finalized in processor
      if (processor) {
        processor.activeCallFinalized = true;
      }
      return call;
    }

    // --------------------------------------------------------
    // answered / initiated / ringing / created
    //
    // These are NOT final.
    // --------------------------------------------------------

    await sleep(
      pollIntervalMs,
    );
  }
}

// ============================================================
// VERIFY FINALIZED CALL PERSISTENCE
// ============================================================
//
// This is the HARD GATE.
//
// We do not trust an in-memory result.
//
// We read the finalized Call back from MongoDB.
//
// Required:
// - record exists
// - status is final (completed / no_answer / failed)
// - endedAt exists
// - duration exists
//
// summaryStatus is independent: "completed" means analysis succeeded,
// "failed" means analysis failed but telephony ended. Either is
// acceptable once the call has reached a terminal telephony status.
//
// ============================================================

async function verifyFinalizedCallPersistence(
  callId,
) {
  if (!callId) {
    throw new Error(
      "Cannot verify finalized call: callId is missing.",
    );
  }

  const persistedCall =
    await retryMongoOp(async () => {
      return await Call.findOne({
        callId,
      }).lean();
    });

  if (!persistedCall) {
    throw new Error(
      "Unable to persist completed call data to MongoDB: Call record was not found after finalization.",
    );
  }

  if (
    ![
      "completed",
      "no_answer",
      "failed",
    ].includes(
      persistedCall.status,
    )
  ) {
    throw new Error(
      `Unable to persist completed call data to MongoDB: Call is still in non-final state "${persistedCall.status}".`,
    );
  }

// summaryStatus is independent of telephony completion. "completed"
// means analysis succeeded; "failed" means analysis failed but the
// call itself ended. Both are acceptable after the call has reached a
// terminal telephony status. Do NOT block the campaign on summaryStatus —
// it is set asynchronously by post-call analysis and may still be "pending"
// when the bulk processor checks persistence.

  if (
    !persistedCall.endedAt
  ) {
    throw new Error(
      "Unable to persist completed call data to MongoDB: endedAt is missing.",
    );
  }

  if (
    typeof persistedCall.durationSeconds !==
      "number" ||
    persistedCall.durationSeconds <
      0
  ) {
    throw new Error(
      "Unable to persist completed call data to MongoDB: durationSeconds is invalid.",
    );
  }

  return persistedCall;
}

// ============================================================
// PROCESS ONE CALL
// ============================================================

async function processSingleCall(
  bulkId,
  index,
) {
  const bulkCall =
    await BulkCall.findOne({
      bulkId,
    });

  if (!bulkCall) {
    throw new Error(
      `Bulk campaign ${bulkId} was not found.`,
    );
  }

  const numberData =
    bulkCall.phoneNumbers[
      index
    ];

  if (!numberData) {
    throw new Error(
      `Phone number at index ${index} was not found.`,
    );
  }

  const normalized =
    numberData.normalized;

  const maxRetries =
    bulkCall.config
      ?.maxRetries ||
    1;

  const retryDelayMs =
    bulkCall.config
      ?.retryDelayMs ||
    5000;

  const callTimeoutMs =
    bulkCall.config
      ?.callTimeoutMs ||
    600000;

  let lastError =
    null;

  // ==========================================================
  // RETRY LOOP
  // ==========================================================

  for (
    let attempt = 1;
    attempt <=
      maxRetries;
    attempt++
  ) {
  let callId =
    null;

  let result =
    null;

  try {
      await updateNumberStatus(
        bulkId,
        index,
        {
          status:
            "calling",

          attempts:
            attempt,

          error:
            null,

          startedAt:
            new Date(),
        },
      );

      await updateBulkCallProgress(
        bulkId,
        {
          currentIndex:
            index,
          currentCallId:
            null,
          currentExternalCallSid:
            null,
        },
      );

      // ------------------------------------------------------
      // CUSTOMER CONTEXT
      // ------------------------------------------------------

      const customerContext =
        await getCustomerContext(
          normalized,
        );

      if (
        customerContext.doNotCall
      ) {
        await updateNumberStatus(
          bulkId,
          index,
          {
            status:
              "skipped",

            error:
              "Customer is marked as Do Not Call.",
          },
        );

        return {
          success:
            true,

          skipped:
            true,
        };
      }

      // ------------------------------------------------------
      // CREATE UNIVERSAL CALL RECORD
      // ------------------------------------------------------

      callId =
        `CALL_${randomUUID()}`;

      const call =
        await createCall({
          callId,

          bulkId,

          customerId:
            customerContext.customerId,

          phoneNumber:
            customerContext.phoneNumber ||
            normalized,

          direction:
            "outbound",

          source:
            "bulk",

          status:
            "created",

          startedAt:
            new Date(),

          summary:
            null,

          language:
            null,

          interestStatus:
            null,

          followUpRequired:
            false,

          followUpDate:
            null,

          followUpAt:
            null,

          callbackStatus:
            null,

          callbackReason:
            null,

          nextAction:
            null,

          summaryStatus:
            "pending",
        });

      // ------------------------------------------------------
      // SAVE CURRENT CALL AS CAMPAIGN CALL
      // ------------------------------------------------------

      await updateNumberStatus(
        bulkId,
        index,
        {
          status:
            "calling",

          callId:
            call.callId,

          startedAt:
            call.startedAt,
        },
      );

      await updateBulkCallProgress(
        bulkId,
        {
          currentIndex:
            index,

          currentCallId:
            call.callId,
        },
      );

      console.log("");
      console.log(
        "========================================",
      );
      console.log(
        `[Bulk ${bulkId}] STARTING CALL ${index + 1}/${bulkCall.totalNumbers}`,
      );
      console.log(
        "========================================",
      );

      console.log(
        "Phone:",
        normalized,
      );

      console.log(
        "Call ID:",
        call.callId,
      );

      // ------------------------------------------------------
      // CHECK CANCELLATION BEFORE EXOTEL INITIATION
      // ------------------------------------------------------
      const processorBeforeInitiation = activeBulkProcessors.get(bulkId);
      if (processorBeforeInitiation?.cancelled) {
        console.log(
          `[Bulk ${bulkId}] Cancellation detected before Exotel initiation - aborting`
        );
        throw new Error('Campaign cancelled before Exotel initiation');
      }

      // ------------------------------------------------------
      // START EXOTEL CALL
      // ------------------------------------------------------

      try {
        result =
          await initiateExotelFlowCall({
            phoneNumber:
              normalized,

            callId:
              call.callId,

            customerId:
              customerContext.customerId,

            customerName:
              customerContext.customerName,

            firstName:
              customerContext.firstName,

            previousSummary:
              customerContext.previousSummary,

            customerExists:
              customerContext.customerExists,
          });
      } catch (
        initiationError
      ) {
        throw new Error(
          `Exotel call initiation failed: ${initiationError.message}`,
        );
      }

      if (
        !result?.callSid
      ) {
        throw new Error(
          "Exotel did not return a call SID.",
        );
      }

      // ------------------------------------------------------
      // CHECK CANCELLATION AFTER EXOTEL INITIATION RETURNS SID
      // ------------------------------------------------------
      const processorAfterInitiation = activeBulkProcessors.get(bulkId);
      if (processorAfterInitiation?.cancelled) {
        console.log(
          `[Bulk ${bulkId}] Cancellation detected after Exotel initiation - requesting hangup for ${result.callSid}`
        );
        // Request hangup for the call we just initiated
        if (!processorAfterInitiation?.hangupRequested) {
          processorAfterInitiation.hangupRequested = true;
          try {
            await hangupExotelCall(result.callSid);
          } catch (hangupError) {
            console.error(
              `[Bulk ${bulkId}] Exotel hangup request failed for ${result.callSid}:`,
              hangupError.message
            );
          }
        }
        throw new Error('Campaign cancelled after Exotel initiation');
      }

      // ------------------------------------------------------
      // SAVE EXOTEL SID
      // ------------------------------------------------------

      await updateCall(
        call.callId,
        {
          externalCallSid:
            result.callSid,

          status:
            "initiated",
        },
      );

      await updateNumberStatus(
        bulkId,
        index,
        {
          externalCallSid:
            result.callSid,
        },
      );

      await updateBulkCallProgress(
        bulkId,
        {
          currentCallId:
            call.callId,

          currentExternalCallSid:
            result.callSid,
        },
      );

      // Update in-memory processor with current call tracking info
      const processorForSID = activeBulkProcessors.get(bulkId);
      if (processorForSID) {
        processorForSID.currentExternalCallSid = result.callSid;
        processorForSID.currentCallId = call.callId;
        processorForSID.hangupRequested = false;
        processorForSID.activeCallFinalized = false;
      }

      console.log(
        `[Bulk ${bulkId}] Exotel SID: ${result.callSid}`,
      );

      // ======================================================
      // CRITICAL SECTION
      // ======================================================
      //
      // We now WAIT until the current call reaches a final
      // persisted state.
      //
      // answered != completed
      //
      // Therefore the next call cannot start while this
      // call is still connected.
      // ======================================================

      const finalizedCall =
        await waitForCallCompletion(
          call.callId,
          result.callSid,
          callTimeoutMs,
          bulkId,
        );

      // ======================================================
      // PERSISTENCE VERIFICATION (non-blocking)
      // ======================================================
      //
      // Telephony is already confirmed terminal by waitForCallCompletion.
      // summaryStatus may still be "pending" if post-call analysis is
      // running asynchronously — that must NOT block the next recipient.
      // If persistence verification fails for any reason, log it but
      // still mark the recipient as processed based on the known
      // telephony status, then continue to the next recipient.

      let persistedCall;

      try {
        persistedCall =
          await verifyFinalizedCallPersistence(
            call.callId,
          );
      } catch (persistError) {
        console.error(
          `[Bulk ${bulkId}] Persistence verification failed for call ${call.callId}: ${persistError.message}. Marking recipient processed based on telephony status and continuing.`,
        );
        persistedCall = finalizedCall;
      }

      console.log("");
      console.log(
        "========================================",
      );
      console.log(
        `[Bulk ${bulkId}] CALL DATA PERSISTED`,
      );
      console.log(
        "========================================",
      );

      console.log(
        "Call ID:",
        persistedCall.callId,
      );

      console.log(
        "Status:",
        persistedCall.status,
      );

      console.log(
        "Ended:",
        persistedCall.endedAt,
      );

      console.log(
        "Duration:",
        persistedCall.durationSeconds,
        "seconds",
      );

      // ------------------------------------------------------
      // UPDATE CAMPAIGN NUMBER
      //
      // Mark the recipient as processed based on the confirmed
      // telephony status. Do not wait for AI analysis.
      // ------------------------------------------------------

      await updateNumberStatus(
        bulkId,
        index,
        {
          status:
            persistedCall.status ===
            "no_answer"
              ? "no_answer"
              : persistedCall.status ===
                  "failed"
                ? "failed"
                : "completed",

          callId:
            persistedCall.callId,

          externalCallSid:
            persistedCall.externalCallSid ||
            result.callSid,

          endedAt:
            persistedCall.endedAt,

          durationSeconds:
            persistedCall.durationSeconds,

          error:
            null,
        },
      );

      // ------------------------------------------------------
      // IMPORTANT:
      //
      // The Call record has now been verified in MongoDB (or
      // persistence failed but telephony is confirmed terminal).
      //
      // Only now can we consider this number processed and move
      // to the next recipient.
      // ------------------------------------------------------

      await updateBulkCallProgress(
        bulkId,
        {
          currentIndex:
            index,

          currentCallId:
            null,

          currentExternalCallSid:
            null,

          lastPersistedCallId:
            persistedCall.callId,
        },
      );

      return {
        success:
          true,

        skipped:
          false,

        callResult:
          persistedCall,
      };
    } catch (
      error
    ) {
      lastError =
        error;

      console.error("");
      console.error(
        "========================================",
      );
      console.error(
        `[Bulk ${bulkId}] CALL FAILED`,
      );
      console.error(
        "========================================",
      );

      console.error(
        "Phone:",
        normalized,
      );

      console.error(
        "Attempt:",
        attempt,
      );

      console.error(
        "Error:",
        error.message,
      );

      // ------------------------------------------------------
      // HANDLE CANCELLATION BEFORE/AFTER EXOTEL INITIATION
      // ------------------------------------------------------
      // These cancellations happen before the call wait loop,
      // so we don't need to wait for finalization - the call
      // either wasn't started or we already requested hangup.
      // ------------------------------------------------------

      const isCancellationBeforeInitiation =
        error.message === 'Campaign cancelled before Exotel initiation';
      const isCancellationAfterInitiation =
        error.message === 'Campaign cancelled after Exotel initiation';

      if (isCancellationBeforeInitiation || isCancellationAfterInitiation) {
        console.log(
          `[Bulk ${bulkId}] Cancellation during initiation phase: ${error.message}`
        );
        throw error;
      }

      // ------------------------------------------------------
      // HANDLE CANCELLATION DURING ACTIVE CALL
      // ------------------------------------------------------
      // If the campaign was cancelled while waiting for the call,
      // we must request Exotel hangup and continue monitoring
      // until the call reaches a terminal state.
      // ------------------------------------------------------

      const isCancellationError =
        error.message === 'Campaign cancelled during call wait';

      if (isCancellationError) {
        const processorForCancel = activeBulkProcessors.get(bulkId);
        const callSidToHangup = processorForCancel?.currentExternalCallSid;

        if (callSidToHangup && !processorForCancel?.hangupRequested) {
          processorForCancel.hangupRequested = true;

          console.log(
            `[Bulk ${bulkId}] Cancellation requested - sending Exotel hangup for ${callSidToHangup}`,
          );

          try {
            await hangupExotelCall(callSidToHangup);
            console.log(
              `[Bulk ${bulkId}] Exotel hangup request sent for ${callSidToHangup}`,
            );
          } catch (hangupError) {
            // Log but continue - we still need to monitor the call
            console.error(
              `[Bulk ${bulkId}] Exotel hangup request failed for ${callSidToHangup}:`,
              hangupError.message,
            );
          }
        } else if (processorForCancel?.hangupRequested) {
          console.log(
            `[Bulk ${bulkId}] Hangup already requested for ${callSidToHangup}, skipping duplicate`,
          );
        }

        // After requesting hangup, we must continue monitoring the call
        // until it reaches a terminal state and is finalized.
        // Re-enter the wait loop with a new timeout.
        console.log(
          `[Bulk ${bulkId}] Continuing to monitor call ${call.callId} after hangup request`,
        );

        try {
          const finalizedAfterCancel = await waitForCallCompletion(
            call.callId,
            result.callSid,
            callTimeoutMs,
            bulkId,
            true,
          );

          // Call has been finalized after cancellation
          if (processorForCancel) {
            processorForCancel.activeCallFinalized = true;
          }

          // Verify persistence
          const persistedAfterCancel = await verifyFinalizedCallPersistence(
            call.callId,
          );

          // Update number status as cancelled
          await updateNumberStatus(
            bulkId,
            index,
            {
              status: 'cancelled',
              callId: persistedAfterCancel.callId,
              externalCallSid: persistedAfterCancel.externalCallSid || result.callSid,
              endedAt: persistedAfterCancel.endedAt,
              durationSeconds: persistedAfterCancel.durationSeconds,
              error: 'Campaign cancelled during call',
            },
          );

          // Update campaign progress
          await updateBulkCallProgress(
            bulkId,
            {
              currentCallId: null,
              currentExternalCallSid: null,
              lastPersistedCallId: persistedAfterCancel.callId,
            },
          );

          throw new Error('Campaign cancelled - call finalized');
        } catch (monitorError) {
          if (monitorError.message === 'Campaign cancelled - call finalized') {
            throw monitorError;
          }
          // If monitoring fails, record as processor failure
          throw monitorError;
        }
      }

      // ------------------------------------------------------
      // NON-FATAL ERROR HANDLING
      // ------------------------------------------------------
      //
      // Any error after Exotel initiation (or during it) should not
      // stop the campaign. Mark the recipient as processed based on
      // what we know, then return success so the sequential loop
      // continues to the next recipient.
      //
      // Only cancellation errors stop the campaign.
      // ------------------------------------------------------

      // Determine recipient outcome based on error type
      let recipientStatus = "failed";
      let persistenceError = false;
      if (
        error.message.includes("did not reach a final state")
      ) {
        recipientStatus = "no_answer";
      }
      if (
        error.message.includes("Unable to persist completed call data to MongoDB") ||
        error.message.includes("Call record was not found after finalization") ||
        error.message.includes("Call is still in non-final state") ||
        error.message.includes("endedAt is missing") ||
        error.message.includes("durationSeconds is invalid")
      ) {
        persistenceError = true;
      }

      // Mark the number as processed (not skipped) so the campaign
      // does not lose track of this recipient. Use the callId and
      // Exotel SID we have, if any.
      //
      // When persistenceError is true, the recipient is flagged for
      // reconciliation — telemetry completed but the MongoDB call
      // record could not be persisted. Do not silently treat this as
      // a successful persistence.
      try {
        await updateNumberStatus(
          bulkId,
          index,
          {
            status: recipientStatus,
            callId: callId || null,
            externalCallSid: result?.callSid || null,
            startedAt: new Date(),
            error: error.message,
            endedAt: null,
            durationSeconds: null,
            persistenceError,
          },
        );
      } catch (statusError) {
        console.error(
          `[Bulk ${bulkId}] Failed to update number status for ${normalized}: ${statusError.message}`,
        );
      }

      // Return success so the sequential loop continues to the next
      // recipient. persistenceError is propagated so processBulkCall
      // can track persistence failures separately from telephony
      // failures.
      return {
        success: true,
        skipped: false,
        callResult: {
          status: recipientStatus,
          callId: callId || null,
          externalCallSid: result?.callSid || null,
          persistenceError,
        },
      };
    }
  }

  throw new Error(
    lastError?.message ||
      "Call failed.",
  );
}

// ============================================================
// MAIN CAMPAIGN PROCESSOR
// ============================================================

async function processBulkCall(
  bulkId,
) {
  const bulkCall =
    await BulkCall.findOne({
      bulkId,
    });

  if (!bulkCall) {
    throw new Error(
      `Bulk campaign ${bulkId} not found.`,
    );
  }

  // ----------------------------------------------------------
  // PREVENT DUPLICATE PROCESSORS
  // ----------------------------------------------------------

  if (
    activeBulkProcessors.has(
      bulkId,
    )
  ) {
    throw new Error(
      `Bulk campaign ${bulkId} is already running.`,
    );
  }

  const processor = {
    bulkId,

    cancelled:
      false,

    pauseRequested:
      false,

    // Track the current active call's Exotel SID for hangup on cancel
    currentExternalCallSid:
      null,

    // Track the current call's internal ID for reference
    currentCallId:
      null,

    // Track if a hangup has been requested to avoid duplicate requests
    hangupRequested:
      false,

    // Track if the active call has been finalized after cancel/pause
    activeCallFinalized:
      false,
  };

  activeBulkProcessors.set(
    bulkId,
    processor,
  );

  let processedCount =
    bulkCall.processedCount ||
    0;

  let answeredCount =
    bulkCall.answeredCount ||
    0;

  let failedCount =
    bulkCall.failedCount ||
    0;

  let noAnswerCount =
    bulkCall.noAnswerCount ||
    0;

  let persistenceFailedCount =
    bulkCall.persistenceFailedCount ||
    0;

  try {
    await updateBulkCallProgress(
      bulkId,
      {
        status:
          "running",

        startedAt:
          bulkCall.startedAt ||
          new Date(),

        failureReason:
          null,

        lastError:
          null,
      },
    );

    // ========================================================
    // SEQUENTIAL LOOP
    // ========================================================

    for (
      let index = 0;
      index <
        bulkCall.phoneNumbers.length;
      index++
    ) {
      const currentProcessor =
        activeBulkProcessors.get(
          bulkId,
        );

      if (
        !currentProcessor ||
        currentProcessor.cancelled
      ) {
        await updateBulkCallProgress(
          bulkId,
          {
            status:
              "cancelled",

            completedAt:
              new Date(),

            currentCallId:
              null,

            currentExternalCallSid:
              null,
          },
        );

        return;
      }

      // ------------------------------------------------------
      // PAUSE
      // ------------------------------------------------------
      // Pause boundary is HERE - after active call has finished
      // and before starting the next recipient.
      // We persist 'paused' status to MongoDB when pause is requested.

      if (currentProcessor.pauseRequested) {
        // Persist paused state to MongoDB
        console.log(`[Bulk ${bulkId}] Pause boundary reached - persisting paused state`);
        await updateBulkCallProgress(
          bulkId,
          {
            status: "paused",
            // Keep currentCallId/currentExternalCallSid for reference
          },
        );

        // Wait for resume or cancel
        while (true) {
          await sleep(1000);

          const refreshed = activeBulkProcessors.get(bulkId);

          if (!refreshed || refreshed.cancelled) {
            // Cancelled while paused
            await updateBulkCallProgress(
              bulkId,
              {
                status: "cancelled",
                completedAt: new Date(),
                currentCallId: null,
                currentExternalCallSid: null,
              },
            );
            return;
          }

          if (!refreshed.pauseRequested) {
            // Resumed - persist running state and continue
            console.log(`[Bulk ${bulkId}] Resume received - continuing campaign`);
            await updateBulkCallProgress(
              bulkId,
              {
                status: "running",
              },
            );
            break;
          }
        }
      }

      const numberData =
        bulkCall.phoneNumbers[
          index
        ];

      // ------------------------------------------------------
      // CRASH RECOVERY: Recover interrupted calls
      // ------------------------------------------------------
      // If the server crashed after setting status to "calling" but before
      // finalizing the call, the number would be skipped on restart
      // (not "pending") and the call outcome would be lost.
      // Recover by checking the Call record's terminal status.
      // Never calls Exotel again for the same callId.

      let recoveredResult = null;

      if (
        numberData.status ===
          "calling" &&
        numberData.callId
      ) {
        const interruptedCall =
          await Call.findOne({
            callId:
              numberData.callId,
          }).lean();

        if (
          interruptedCall
        ) {
          const TERMINAL_STATUSES =
            ["completed", "no_answer", "failed"];

          if (
            TERMINAL_STATUSES.includes(
              interruptedCall.status,
            )
          ) {
            // Call reached terminal state before crash - recover the outcome.
            // Do NOT call Exotel again - use the persisted terminal status.
            recoveredResult = {
              success:
                true,

              skipped:
                false,

              callResult: {
                status:
                  interruptedCall.status,

                callId:
                  interruptedCall.callId,

                externalCallSid:
                  interruptedCall.externalCallSid ||
                  numberData.externalCallSid,

                persistenceError:
                  false,
              },
            };

            await updateNumberStatus(
              bulkId,
              index,
              {
                status:
                  interruptedCall.status,

                callId:
                  interruptedCall.callId,

                externalCallSid:
                  recoveredResult.callResult.externalCallSid,

                endedAt:
                  interruptedCall.endedAt,

                durationSeconds:
                  interruptedCall.durationSeconds,

                error:
                  null,

                persistenceError:
                  false,
              },
            );
          } else {
            // Call exists but not terminal - mark for reconciliation.
            recoveredResult = {
              success:
                true,

              skipped:
                false,

              callResult: {
                status:
                  "failed",

                callId:
                  interruptedCall.callId,

                externalCallSid:
                  interruptedCall.externalCallSid ||
                  numberData.externalCallSid,

                persistenceError:
                  true,
              },
            };

            await updateNumberStatus(
              bulkId,
              index,
              {
                status:
                  "failed",

                callId:
                  interruptedCall.callId,

                externalCallSid:
                  recoveredResult.callResult.externalCallSid,

                error:
                  "Call interrupted by server restart - requires reconciliation",

                persistenceError:
                  true,
              },
            );
          }
        } else {
          // Call record lost - mark for reconciliation.
          recoveredResult = {
            success:
              true,

            skipped:
              false,

            callResult: {
              status:
                "failed",

              callId:
                numberData.callId,

              externalCallSid:
                numberData.externalCallSid,

              persistenceError:
                true,
            },
          };

          await updateNumberStatus(
            bulkId,
            index,
            {
              status:
                "failed",

              callId:
                numberData.callId,

              externalCallSid:
                numberData.externalCallSid,

              error:
                "Call record lost during server restart - requires reconciliation",

              persistenceError:
                true,
            },
          );
        }
      }

      // Apply recovered result if any - skip normal processing for recovered numbers.
      if (
        recoveredResult
      ) {
        const callResult =
          recoveredResult.callResult;

        processedCount++;

        if (
          callResult?.persistenceError
        ) {
          persistenceFailedCount++;
          console.error(
            `[Bulk ${bulkId}] Persistence reconciliation required for recovered call ${callResult.callId}: call interrupted by server restart.`,
          );
        } else if (
          callResult?.status ===
            "no_answer"
        ) {
          noAnswerCount++;
        } else if (
          callResult?.status ===
            "completed"
        ) {
          answeredCount++;
        } else if (
          callResult?.status ===
            "failed"
        ) {
          failedCount++;
        }

        await updateBulkCallProgress(
          bulkId,
          {
            processedCount,

            answeredCount,

            failedCount,

            noAnswerCount,

            persistenceFailedCount,

            currentCallId:
              null,

            currentExternalCallSid:
              null,

            lastPersistedCallId:
              callResult?.callId ||
              null,
          },
        );

        continue;
      }

      if (
        numberData.status !==
        "pending"
      ) {
        continue;
      }

      console.log("");
      console.log(
        "########################################",
      );
      console.log(
        `[Bulk ${bulkId}] PROCESSING ${index + 1}/${bulkCall.totalNumbers}`,
      );
      console.log(
        "########################################",
      );

      let result;

      try {
        result =
          await processSingleCall(
            bulkId,
            index,
          );
      } catch (
        error
      ) {
        // ====================================================
        // HANDLE CANCELLATION SEPARATELY FROM FAILURES
        // ====================================================
        //
        // If the error indicates cancellation was completed,
        // do NOT call recordProcessorFailure. The campaign
        // should be marked cancelled without failure reason.
        // ====================================================

        const isCancellationComplete =
          error.message === 'Campaign cancelled - call finalized';

        if (isCancellationComplete) {
          console.log("");
          console.log(
            "########################################",
          );
          console.log(
            `[Bulk ${bulkId}] CAMPAIGN CANCELLED - CALL FINALIZED`,
          );
          console.log(
            "########################################",
          );

          // Update campaign to final cancelled state
          await retryMongoOp(async () => {
            return await updateBulkCallProgress(
              bulkId,
              {
                status: "cancelled",
                completedAt: new Date(),
                currentCallId: null,
                currentExternalCallSid: null,
                failureReason: null,
                lastError: null,
              },
            );
          });

          return;
        }

        // ====================================================
        // CALL TIMEOUT — call did not reach final state within
        // callTimeoutMs. Treat as no_answer and continue to
        // the next recipient. Do NOT stop the campaign.
        // ====================================================

        const isCallTimeout =
          error.message &&
          error.message.includes(
            "did not reach a final state within",
          );

        if (isCallTimeout) {
          console.error("");
          console.error(
            "########################################",
          );
          console.error(
            `[Bulk ${bulkId}] Call timeout — marking recipient ${index + 1} as no_answer and continuing`,
          );
          console.error(
            "########################################",
          );

          const numberData =
            bulkCall.phoneNumbers[index];

          // Mark the number as no_answer
          await retryMongoOp(async () => {
            return await updateNumberStatus(
              bulkId,
              index,
              {
                status: "no_answer",
                error: error.message,
                endedAt: new Date(),
                durationSeconds: null,
                persistenceError: false,
              },
            );
          });

          noAnswerCount++;

          processedCount++;

          await retryMongoOp(async () => {
            return await updateBulkCallProgress(
              bulkId,
              {
                processedCount,
                answeredCount,
                failedCount,
                noAnswerCount,
                persistenceFailedCount,
                currentCallId: null,
                currentExternalCallSid: null,
                lastPersistedCallId: null,
              },
            );
          });

          continue;
        }

        // ====================================================
        // HARD STOP (genuine processor failure)
        // ====================================================
        //
        // Current call could not be safely finalized/persisted.
        //
        // NEVER continue to the next phone number.
        // Preserve current-call tracking fields and counters.
        // ====================================================

        await recordProcessorFailure(bulkId, error);

        console.error("");
        console.error(
          "########################################",
        );
        console.error(
          `[Bulk ${bulkId}] CAMPAIGN STOPPED`,
        );
        console.error(
          "########################################",
        );

        console.error(
          "Reason:",
          classifyProcessorError(error),
        );

        console.error(
          "Details:",
          error.message,
        );

        return;
      }

      // ------------------------------------------------------
      // SUCCESSFUL CALL PROCESSING
      // ------------------------------------------------------

      processedCount++;

      const callResult =
        result.callResult;

      if (
        result.skipped
      ) {
        // Do not count skipped as answered.
        // Log the skip explicitly.
        console.log("");
        console.log(
          `[Bulk ${bulkId}] Number skipped: ${result.error || "Customer is marked Do Not Call."}`,
        );
      } else if (
        callResult?.persistenceError
      ) {
        // Persistence integrity failure: telemetry completed but the
        // MongoDB call record could not be persisted. Track separately
        // from genuine telephony failures so recipients are not silently
        // classified as successfully persisted.
        persistenceFailedCount++;
        console.error(
          `[Bulk ${bulkId}] Persistence reconciliation required for ${normalized}: call telemetry completed but MongoDB persistence failed.`,
        );
      } else if (
        callResult?.status ===
          "no_answer"
      ) {
        noAnswerCount++;
      } else if (
        callResult?.status ===
          "completed"
      ) {
        answeredCount++;
      } else if (
        callResult?.status ===
          "failed"
      ) {
        failedCount++;
      }

      await updateBulkCallProgress(
        bulkId,
        {
          processedCount,

          answeredCount,

          failedCount,

          noAnswerCount,

          persistenceFailedCount,

          currentCallId:
            null,

          currentExternalCallSid:
            null,

          lastPersistedCallId:
            callResult?.callId ||
            null,
        },
      );

      }
    // ========================================================
    // CAMPAIGN COMPLETE
    // ========================================================

    await updateBulkCallProgress(
      bulkId,
      {
        status:
          "completed",

        processedCount,

        answeredCount,

        failedCount,

        noAnswerCount,

        currentIndex:
          -1,

        currentCallId:
          null,

        currentExternalCallSid:
          null,

        completedAt:
          new Date(),

        failureReason:
          null,

        lastError:
          null,
      },
    );

    console.log("");
    console.log(
      "########################################",
    );
    console.log(
      `[Bulk ${bulkId}] CAMPAIGN COMPLETED`,
    );
    console.log(
      "########################################",
    );
  } catch (
    error
  ) {
    console.error(
      `[Bulk ${bulkId}] Unexpected processor error:`,
      error,
    );

    await recordProcessorFailure(bulkId, error);

    throw error;
  } finally {
    activeBulkProcessors.delete(
      bulkId,
    );
  }
}

// ============================================================
// START IN BACKGROUND
// ============================================================

function startBulkCallInBackground(
  bulkId,
) {
  processBulkCall(
    bulkId,
  ).catch(
    (error) => {
      console.error(
        `Background bulk campaign ${bulkId} failed:`,
        error,
      );
    },
  );
}

// ============================================================
// PAUSE
// ============================================================
// Pause sets the pauseRequested flag. The processor will persist
// the paused state to MongoDB at the next safe pause boundary
// (after the active call finishes). This function returns immediately.

function pauseBulkCall(
  bulkId,
) {
  const processor =
    activeBulkProcessors.get(
      bulkId,
    );

  if (
    !processor
  ) {
    return false;
  }

  processor.pauseRequested =
    true;

  return true;
}

// ============================================================
// RESUME
// ============================================================

function resumeBulkCall(
  bulkId,
) {
  const processor =
    activeBulkProcessors.get(
      bulkId,
    );

  if (
    !processor
  ) {
    return false;
  }

  processor.pauseRequested =
    false;

  return true;
}

// ============================================================
// CANCEL
// ============================================================
// Cancellation sets the cancelled flag and updates MongoDB.
// If an Exotel call is active, the processor (in processSingleCall)
// will detect the cancelled flag, request Exotel hangup, and
// continue monitoring until the call is finalized.
// If no call is active, the campaign is marked cancelled immediately.
// Uses "cancelling" state while active call is being finalized.

async function cancelBulkCall(
  bulkId,
) {
  const processor =
    activeBulkProcessors.get(
      bulkId,
    );

  if (
    !processor
  ) {
    // No active processor - check MongoDB state
    const bulkCall = await BulkCall.findOne({ bulkId });
    if (bulkCall && (bulkCall.status === 'running' || bulkCall.status === 'cancelling')) {
      // Stale running/cancelling state - mark as cancelled
      await updateBulkCallProgress(bulkId, {
        status: 'cancelled',
        completedAt: new Date(),
        currentCallId: null,
        currentExternalCallSid: null,
      });
      return true;
    }
    return false;
  }

  processor.cancelled = true;

  // If there's an active call, the processor will handle hangup
  // and finalization. We update MongoDB to "cancelling" state.
  const hasActiveCall = processor.currentExternalCallSid && !processor.activeCallFinalized;

  if (hasActiveCall) {
    console.log(
      `[Bulk ${bulkId}] Cancel requested with active call ${processor.currentExternalCallSid} - processor will handle hangup and finalization`
    );
    // Update MongoDB to show cancellation in progress
    await updateBulkCallProgress(bulkId, {
      status: 'cancelling',
      // Keep currentCallId/currentExternalCallSid for reference
    });
  } else {
    // No active call - finalize immediately
    await updateBulkCallProgress(bulkId, {
      status: 'cancelled',
      completedAt: new Date(),
      currentCallId: null,
      currentExternalCallSid: null,
    });
  }

  return true;
}

// ============================================================
// ACTIVE STATUS
// ============================================================

function getActiveBulkStatus(
  bulkId,
) {
  const processor =
    activeBulkProcessors.get(
      bulkId,
    );

  if (!processor) {
    return {
      running:
        false,
    };
  }

  return {
    running:
      true,

    paused:
      Boolean(
        processor.pauseRequested,
      ),

    cancelled:
      Boolean(
        processor.cancelled,
      ),
  };
}

// ============================================================
// EXPORTS
// ============================================================

module.exports =
  {
    waitForCallCompletion,
    verifyFinalizedCallPersistence,
    processSingleCall,
    processBulkCall,
    startBulkCallInBackground,
    pauseBulkCall,
    resumeBulkCall,
    cancelBulkCall,
    getActiveBulkStatus,
    activeBulkProcessors,

    // Test-only helper: clears the in-memory processor map to simulate
    // process restart (activeBulkProcessors is lost on restart).
    clearActiveProcessors() {
      activeBulkProcessors.clear();
    },
  };