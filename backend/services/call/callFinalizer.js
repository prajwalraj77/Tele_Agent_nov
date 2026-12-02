// ============================================================
// CALL FINALIZER
// ============================================================
// Finalizes calls and persists the Call before profile updates.
// ============================================================

const {
  analyzeCall,
  buildCustomerConversationProfile,
} = require("../callAnalysis");

const {
  getCallById,
  updateCall,
  updateCallByExternalSid,
} = require("../callService");

const {
  findOrCreateCustomerByPhoneNumber,
  updateCustomerAfterCall,
} = require("../customerService");

const Customer =
  require("../../models/Customer");

const VALID_OUTCOMES = [
  "normal",
  "callback_requested",
  "demo_visit_confirmed",
  "not_interested",
  "no_response",
];

// Prevent secondary AI processing from blocking Call persistence.
async function withTimeout(
  promise,
  timeoutMs,
  fallback,
) {
  let timer = null;

  try {
    return await Promise.race([
      promise,

      new Promise((resolve) => {
        timer =
          setTimeout(() => {
            console.warn(
              `Operation timed out after ${timeoutMs}ms.`,
            );

            resolve(fallback);
          }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

// Finds the Call.
async function resolveCall({
  callId,
  externalCallSid,
}) {
  if (callId) {
    return await getCallById(
      callId,
    );
  }

  if (externalCallSid) {
    const Call =
      require("../../models/Call");

    return await Call.findOne({
      externalCallSid,
    });
  }

  return null;
}

// Updates a Call by ID or Exotel SID.
async function updateExistingCall(
  callId,
  externalCallSid,
  updates,
) {
  if (callId) {
    return await updateCall(
      callId,
      updates,
    );
  }

  if (externalCallSid) {
    return await updateCallByExternalSid(
      externalCallSid,
      updates,
    );
  }

  return null;
}

// Builds callback date in India time.
function buildFollowUpDate(
  callbackDate,
) {
  if (!callbackDate) {
    return null;
  }

  const followUpDate =
    new Date(
      `${callbackDate}T00:00:00+05:30`,
    );

  if (
    Number.isNaN(
      followUpDate.getTime(),
    )
  ) {
    return null;
  }

  return followUpDate;
}

// Builds callback date/time in India time.
function buildFollowUpAt(
  callbackDate,
  callbackTime,
) {
  if (
    !callbackDate ||
    !callbackTime
  ) {
    return null;
  }

  const followUpAt =
    new Date(
      `${callbackDate}T${callbackTime}:00+05:30`,
    );

  if (
    Number.isNaN(
      followUpAt.getTime(),
    )
  ) {
    return null;
  }

  return followUpAt;
}

// ============================================================
// FINALIZE CALL
// ============================================================

async function finalizeCall({
  callId = null,
  externalCallSid = null,
  phoneNumber = null,
  conversation = [],
  reason = "stop",
  callOutcome = null,
}) {
  const endedAt =
    new Date();

  try {
    console.log("");
    console.log(
      "=================================",
    );
    console.log(
      "STARTING CALL FINALIZATION",
    );
    console.log(
      "=================================",
    );

    // ========================================================
    // 1. FIND EXISTING CALL
    // ========================================================

    const call =
      await resolveCall({
        callId,
        externalCallSid,
      });

    if (!call) {
      console.error(
        "Call finalization failed: Call record not found.",
      );

      return null;
    }

    const resolvedPhoneNumber =
      phoneNumber ||
      call.phoneNumber ||
      null;

    const startedAt =
      call.startedAt
        ? new Date(
            call.startedAt,
          )
        : endedAt;

    const durationSeconds =
      Math.max(
        0,
        Math.round(
          (
            endedAt.getTime() -
            startedAt.getTime()
          ) /
            1000,
        ),
      );

    // ========================================================
    // IMPORTANT
    // ========================================================
    // "normal" is a valid outcome, but it is NOT a meaningful
    // explicit customer instruction.
    //
    // Therefore, only non-normal voice outcomes are allowed
    // to override Gemini's analysis.
    // ========================================================

    const rawProvidedOutcome =
      VALID_OUTCOMES.includes(
        callOutcome,
      )
        ? callOutcome
        : null;

    const meaningfulProvidedOutcome =
      rawProvidedOutcome &&
      rawProvidedOutcome !==
        "normal"
        ? rawProvidedOutcome
        : null;

    // ========================================================
    // 2. SAVE BASIC COMPLETION DATA FIRST
    // ========================================================

    let updatedCall =
      await updateExistingCall(
        callId,
        externalCallSid,
        {
          status:
            meaningfulProvidedOutcome ===
            "no_response"
              ? "no_answer"
              : "completed",

          endedAt,

          durationSeconds,

          summaryStatus:
            Array.isArray(
              conversation,
            ) &&
            conversation.length >
              0
              ? "pending"
              : "completed",

          ...(meaningfulProvidedOutcome
            ? {
                callOutcome:
                  meaningfulProvidedOutcome,
              }
            : {}),
        },
      );

    if (!updatedCall) {
      console.error(
        "Call finalization failed: Call could not be updated.",
      );

      return null;
    }

    console.log(
      "CALL BASIC COMPLETION DATA SAVED:",
      updatedCall.callId,
    );

    // ========================================================
    // 3. NO TRANSCRIPT
    // ========================================================

    if (
      !Array.isArray(
        conversation,
      ) ||
      conversation.length ===
        0
    ) {
      // First, run required customer finalization/persistence.
      // Only after it succeeds, mark summaryStatus as completed.
      try {
        await updateCustomerAfterFinalization(
          call,
          resolvedPhoneNumber,
          updatedCall,
          endedAt,
          null,
          null,
          false,
          null,
          "uncertain",
          null,
        );
      } catch (error) {
        // Customer persistence failed - mark finalization as failed and propagate.
        try {
          await updateExistingCall(
            callId,
            externalCallSid,
            {
              summaryStatus: "failed",
            },
          );
        } catch (updateError) {
          console.error(
            "Failed to mark summaryStatus as failed after customer error:",
            updateError,
          );
        }
        throw error;
      }

      // Customer persistence succeeded - now mark analysis as completed.
      updatedCall =
        await updateExistingCall(
          callId,
          externalCallSid,
          {
            summaryStatus:
              "completed",
          },
        );

      console.log(
        "Call saved without transcript - analysis marked completed.",
      );

      return updatedCall;
    }

    // ========================================================
    // 4. AI ANALYSIS
    // ========================================================

    let analysis =
      null;

    let analysisError =
      null;

    try {
      console.log(
        "Analyzing completed call...",
      );

      analysis =
        await analyzeCall(
          conversation,
        );

      console.log("");
      console.log(
        "=================================",
      );
      console.log(
        "CALL ANALYSIS COMPLETE",
      );
      console.log(
        "=================================",
      );

      console.log(
        "Customer Name:",
        analysis.customerName ||
          "Not detected",
      );

      console.log(
        "Summary:",
        analysis.summary ||
          "No summary",
      );

      console.log(
        "Language:",
        analysis.language ||
          "Unknown",
      );

      console.log(
        "Interest:",
        analysis.interestStatus ||
          "uncertain",
      );

      console.log(
        "Analysis Outcome:",
        analysis.callOutcome ||
          "normal",
      );
    } catch (
      analysisErr
    ) {
      analysisError =
        analysisErr;

      console.error(
        "Call analysis failed:",
        analysisErr.message,
      );
    }

    // ========================================================
    // 5. ANALYSIS SUCCESS
    // ========================================================

    if (
      analysis &&
      !analysisError
    ) {
      let finalOutcome =
        meaningfulProvidedOutcome ||
        (
          VALID_OUTCOMES.includes(
            analysis.callOutcome,
          )
            ? analysis.callOutcome
            : "normal"
        );

      // Explicit no-response reason
      // from the voice layer remains authoritative.
      if (
        reason ===
        "customer_no_response"
      ) {
        finalOutcome =
          "no_response";
      }

      // Explicit call completion
      // from the voice layer means the customer only wants to
      // end the current conversation and has NOT expressed
      // disinterest in Tejo EV.
      if (
        reason ===
        "call_completed"
      ) {
        finalOutcome =
          "normal";
      }

      // ======================================================
      // NOT INTERESTED
      // ======================================================

      if (
        finalOutcome ===
        "not_interested"
      ) {
        analysis.interestStatus =
          "not_interested";

        analysis.followUpRequired =
          false;

        analysis.callbackDate =
          null;

        analysis.callbackTime =
          null;

        analysis.callbackReason =
          null;
      }

      // ======================================================
      // DEMO / VISIT
      // ======================================================

      if (
        finalOutcome ===
        "demo_visit_confirmed"
      ) {
        analysis.followUpRequired =
          false;

        analysis.callbackDate =
          null;

        analysis.callbackTime =
          null;

        analysis.callbackReason =
          null;
      }

      // ======================================================
      // CALLBACK
      // ======================================================

      if (
        finalOutcome ===
        "callback_requested"
      ) {
        analysis.followUpRequired =
          true;

        if (
          !analysis.callbackReason
        ) {
          analysis.callbackReason =
            "Customer requested a callback.";
        }
      }

      // ======================================================
      // NO RESPONSE
      // ======================================================

      if (
        finalOutcome ===
        "no_response"
      ) {
        analysis.followUpRequired =
          false;

        analysis.callbackDate =
          null;

        analysis.callbackTime =
          null;

        analysis.callbackReason =
          null;
      }

      const explicitlyNotInterested =
        analysis.interestStatus ===
          "not_interested" ||
        finalOutcome ===
          "not_interested";

      const followUpRequired =
        finalOutcome ===
        "callback_requested"
          ? true
          : !explicitlyNotInterested &&
            finalOutcome !==
              "demo_visit_confirmed" &&
            finalOutcome !==
              "no_response" &&
            Boolean(
              analysis.followUpRequired,
            );

      const followUpDate =
        followUpRequired
          ? buildFollowUpDate(
              analysis.callbackDate,
            )
          : null;

      const followUpAt =
        followUpRequired
          ? buildFollowUpAt(
              analysis.callbackDate,
              analysis.callbackTime,
            )
          : null;

      const callbackStatus =
        finalOutcome ===
        "callback_requested"
          ? "pending"
          : followUpAt &&
            followUpRequired
            ? "pending"
            : null;

      const nextAction =
        followUpRequired
          ? analysis.nextAction || null
          : null;

      const analysisUpdates =
        {
          summary:
            analysis.summary ||
            "No summary available.",

          language:
            analysis.language ||
            null,

          interestStatus:
            explicitlyNotInterested
              ? "not_interested"
              : analysis.interestStatus ||
                "uncertain",

          callOutcome:
            finalOutcome,

          followUpRequired,

          followUpDate,

          followUpAt,

          callbackStatus,

          callbackReason:
            followUpRequired
              ? analysis.callbackReason ||
                null
              : null,

          nextAction,

          status:
            finalOutcome === "no_response"
              ? "no_answer"
              : "completed",

          // NOTE: summaryStatus is intentionally NOT set here.
          // It is set only after customer persistence succeeds,
          // ensuring the bulk persistence gate does not advance
          // until full finalization (Call + Customer) is durable.
        };

      // ======================================================
      // SAVE ANALYSIS (without final summaryStatus)
      // ======================================================

      updatedCall =
        await updateExistingCall(
          callId,
          externalCallSid,
          analysisUpdates,
        );

      if (!updatedCall) {
        throw new Error(
          "Call analysis completed, but the Call record could not be updated.",
        );
      }

      console.log(
        "CALL RECORD UPDATED WITH ANALYSIS:",
        updatedCall.callId,
      );

      // ======================================================
      // UPDATE CUSTOMER (must succeed before finalization is complete)
      // ======================================================

      try {
        await updateCustomerAfterFinalization(
          call,
          resolvedPhoneNumber,
          updatedCall,
          endedAt,
          analysis,
          analysis.summary,
          followUpRequired,
          analysis.callbackReason,
          analysis.interestStatus,
          analysis.customerName,
        );
      } catch (error) {
        // Customer persistence failed - mark finalization as failed and propagate.
        try {
          await updateExistingCall(
            callId,
            externalCallSid,
            {
              summaryStatus: "failed",
            },
          );
        } catch (updateError) {
          console.error(
            "Failed to mark summaryStatus as failed after customer error:",
            updateError,
          );
        }
        throw error;
      }

      // ======================================================
      // FINALIZE: mark summaryStatus completed only after
      // customer persistence has succeeded.
      // ======================================================

      updatedCall =
        await updateExistingCall(
          callId,
          externalCallSid,
          {
            summaryStatus: "completed",
          },
        );

      if (!updatedCall) {
        throw new Error(
          "Call finalization complete, but final summaryStatus update failed.",
        );
      }

      console.log("");
      console.log(
        "=================================",
      );
      console.log(
        "CALL FINALIZED SUCCESSFULLY",
      );
      console.log(
        "=================================",
      );

      console.log(
        "Call ID:",
        updatedCall.callId,
      );

      console.log(
        "Customer ID:",
        updatedCall.customerId ||
          call.customerId ||
          "None",
      );

      console.log(
        "Call Outcome:",
        finalOutcome,
      );

      console.log(
        "Interest:",
        analysis.interestStatus ||
          "uncertain",
      );

      console.log(
        "Follow-up Required:",
        followUpRequired,
      );

      console.log(
        "Conversation Rate:",
        "Not calculated",
      );

      console.log(
        "=================================",
      );
      console.log("");

      // ----------------------------------------------------------
      // IF THIS IS A CALLBACK ATTEMPT, MARK ORIGINAL CALLBACK COMPLETED
      // ----------------------------------------------------------
      if (call.originalCallId) {
        try {
          const { updateCall } = require("../callService");
          await updateCall(call.originalCallId, {
            callbackStatus: "completed",
          });
          console.log(
            "Original callback request marked completed:",
            call.originalCallId
          );
        } catch (callbackUpdateError) {
          console.error(
            "Failed to update original callback status:",
            callbackUpdateError.message
          );
          // Non-fatal - log but don't fail the finalization
        }
      }

      return updatedCall;
    }

    // ========================================================
    // 6. ANALYSIS FAILED
    // ========================================================

    updatedCall =
      await updateExistingCall(
        callId,
        externalCallSid,
        {
          summaryStatus:
            "failed",

          status:
            meaningfulProvidedOutcome ===
            "no_response"
              ? "no_answer"
              : "completed",

          summary:
            "AI analysis unavailable: " +
            (
              analysisError?.message ||
              "Unknown error"
            ),

          callOutcome:
            meaningfulProvidedOutcome ||
            call.callOutcome ||
            "normal",
        },
      );

    if (!updatedCall) {
      console.error(
        "Call was completed, but final analysis-status update failed.",
      );

      return call;
    }

    console.log(
      "CALL RECORD SAVED (analysis failed):",
      updatedCall.callId,
    );

    await updateCustomerAfterFinalization(
      call,
      resolvedPhoneNumber,
      updatedCall,
      endedAt,
      null,
      null,
      false,
      null,
      "uncertain",
      null,
    );

    console.log("");
    console.log(
      "=================================",
    );
    console.log(
      "CALL FINALIZED (analysis skipped)",
    );
    console.log(
      "=================================",
    );

    console.log(
      "Call ID:",
      updatedCall.callId,
    );

    console.log(
      "Customer ID:",
      updatedCall.customerId ||
        call.customerId ||
        "None",
    );

    console.log(
      "Call Outcome:",
      meaningfulProvidedOutcome ||
        call.callOutcome ||
        "normal",
    );

    console.log(
      "Interest:",
      "uncertain",
    );

    console.log(
      "Follow-up Required:",
      false,
    );

    console.log(
      "Conversation Rate:",
      "Not calculated",
    );

    console.log(
      "=================================",
    );
    console.log("");

    
      // ----------------------------------------------------------
      // IF THIS IS A CALLBACK ATTEMPT, MARK ORIGINAL CALLBACK COMPLETED
      // ----------------------------------------------------------
      if (call.originalCallId) {
        try {
          const { updateCall } = require("../callService");
          await updateCall(call.originalCallId, {
            callbackStatus: "completed",
          });
          console.log(
            "Original callback request marked completed:",
            call.originalCallId
          );
        } catch (callbackUpdateError) {
          console.error(
            "Failed to update original callback status:",
            callbackUpdateError.message
          );
          // Non-fatal - log but don't fail the finalization
        }
      }

return updatedCall;
  } catch (
    error
  ) {
    console.error(
      "CALL FINALIZATION FAILED:",
      error,
    );

    throw error;
  }
}

// ============================================================
// CUSTOMER UPDATE
// ============================================================

async function updateCustomerAfterFinalization(
  call,
  resolvedPhoneNumber,
  updatedCall,
  endedAt,
  analysis,
  summary,
  followUpRequired,
  callbackReason,
  interestStatus,
  customerName,
) {
  let customerId =
    call.customerId ||
    updatedCall?.customerId ||
    null;

  let customer =
    null;

  try {
    if (
      customerId
    ) {
      customer =
        await Customer.findOne(
          {
            customerId,
          },
        );
    }

    if (
      !customerId &&
      resolvedPhoneNumber
    ) {
      const result =
        await findOrCreateCustomerByPhoneNumber({
          phoneNumber:
            resolvedPhoneNumber,

          name:
            customerName ||
            null,

          source:
            "call",
        });

      customer =
        result.customer;

      customerId =
        customer.customerId;

      // Update the Call document with the customerId so future queries can find it
      if (customerId) {
        await updateExistingCall(
          call.callId,
          call.externalCallSid,
          { customerId },
        );
        // Also update the local object that will be returned
        if (updatedCall) {
          updatedCall.customerId = customerId;
        }
      }
    }
  } catch (
    error
  ) {
    console.error(
      "Customer lookup failed after Call was saved:",
      error,
    );

    throw error;
  }

  if (
    !customerId
  ) {
    console.log(
      "No customer ID available. Call already saved.",
    );

    return updatedCall;
  }

  let conversationSummary =
    customer?.conversationSummary ||
    customer?.latestSummary ||
    null;

  let conversationRate =
    customer?.conversationRate ??
    null;

  // ========================================================
  // CUSTOMER PROFILE (Deterministic Node.js Merge - No External API)
  // ========================================================
  // buildCustomerConversationProfile now does the merge in Node.js
  // without calling any external model.
  // ========================================================

  if (
    analysis &&
    analysis.summary
  ) {
    const customerProfile = await buildCustomerConversationProfile({
      previousSummary: conversationSummary,
      previousConversationRate: conversationRate,
      currentSummary: analysis.summary,
      currentInterestStatus: analysis.interestStatus,
    });

    conversationSummary = customerProfile.summary;
    conversationRate = customerProfile.conversationRate;
  }

  const explicitlyNotInterested =
    interestStatus ===
    "not_interested";

  if (
    explicitlyNotInterested
  ) {
    conversationRate =
      0;
  }

  // ========================================================
  // SAVE CUSTOMER (with retry on stale finalization)
  // ========================================================

  // If updateCustomerAfterCall returns null, it means a newer call
  // has already updated the customer. We need to re-read, re-merge,
  // and retry to preserve both calls' information.
  let customerUpdateResult = null;
  let retryCount = 0;
  const maxRetries = 3;

  // Variables that may be updated on retry
  let currentCallData = {
    ...(call.toObject?.() || call),
    callId: updatedCall?.callId || call.callId,
    customerId,
    endedAt,
    followUpDate:
      followUpRequired && analysis?.callbackDate
        ? buildFollowUpDate(analysis.callbackDate)
        : null,
    followUpAt:
      followUpRequired && analysis?.callbackDate && analysis?.callbackTime
        ? buildFollowUpAt(analysis.callbackDate, analysis.callbackTime)
        : null,
  };

  let currentAnalysis = {
    customerName: analysis?.customerName || null,
    ...(analysis || {}),
    interestStatus:
      explicitlyNotInterested
        ? "not_interested"
        : interestStatus || "uncertain",
    followUpRequired,
    callbackReason: followUpRequired ? callbackReason : null,
  };

  while (retryCount <= maxRetries) {
    try {
      customerUpdateResult = await withTimeout(
        updateCustomerAfterCall(
          customerId,
          currentAnalysis,
          currentCallData,
          conversationSummary,
          conversationRate,
        ),

        10000,

        null,
      );

      if (customerUpdateResult) {
        // Success - customer updated
        console.log(
          "CUSTOMER RECORD SAVED.",
        );
        break;
      }

      // customerUpdateResult is null - stale finalization detected
      // A newer call has already updated the customer.
      // Re-read customer, re-merge conversation summary, and retry.
      retryCount++;

      if (retryCount > maxRetries) {
        console.error(
          `Customer update failed after ${maxRetries} retries: newer call keeps overwriting. Giving up.`,
        );
        throw new Error(
          `Customer update failed after ${maxRetries} retries due to concurrent newer calls.`,
        );
      }

      console.warn(
        `Stale finalization detected (attempt ${retryCount}/${maxRetries}). Re-reading customer and re-merging...`,
      );

      // Re-read the latest customer document
      const latestCustomer = await Customer.findOne(
        { customerId },
      ).lean();

      if (!latestCustomer) {
        console.error(
          "Customer not found on retry.",
        );
        throw new Error(
          "Customer not found during retry.",
        );
      }

      // Re-merge: combine the latest customer memory with this call's analysis
      const latestConversationSummary =
        latestCustomer.conversationSummary ||
        latestCustomer.latestSummary ||
        null;

      const latestConversationRate =
        typeof latestCustomer.conversationRate ===
          "number"
          ? latestCustomer.conversationRate
          : null;

      // Merge this call's summary with the latest customer memory
      // using the same logic as buildCustomerConversationProfile fallback
      if (analysis && analysis.summary) {
        if (
          latestConversationSummary &&
          analysis.summary
        ) {
          conversationSummary = `PREVIOUS CUSTOMER CONTEXT:
${latestConversationSummary}

LATEST CALL:
${analysis.summary}`;
        } else if (latestConversationSummary) {
          conversationSummary = latestConversationSummary;
        } else {
          conversationSummary = analysis.summary;
        }

        conversationRate =
          explicitlyNotInterested
            ? 0
            : latestConversationRate;
      }

      // CRITICAL FIX: For the retry to succeed, we must use the LATEST
      // customer's latestCallAt as the endedAt so the conditional update
      // ($lte) passes. We also preserve the latest customer's
      // latestCallId, follow-up state, doNotCall, and interestStatus
      // by passing them in callData/analysis. This ensures we only
      // append our conversation summary without overwriting the newer
      // call's metadata.
      currentCallData = {
        ...(call.toObject?.() || call),
        callId: latestCustomer.latestCallId || call.callId,
        customerId,
        // Use the LATEST call's endedAt so conditional update passes
        endedAt: latestCustomer.latestCallAt || endedAt,
        // Preserve latest customer's follow-up state
        followUpDate: latestCustomer.followUpDate || null,
        followUpAt: latestCustomer.followUpAt || null,
      };

      currentAnalysis = {
        customerName: analysis?.customerName || null,
        ...(analysis || {}),
        // Preserve latest customer's interest status and follow-up state
        interestStatus: latestCustomer.interestStatus || interestStatus || "uncertain",
        followUpRequired: latestCustomer.followUpRequired || false,
        callbackReason: latestCustomer.callbackReason || null,
        // Do NOT force callOutcome from older call - let latest customer's
        // interestStatus determine doNotCall. This prevents an older
        // "not_interested" from overriding a newer "interested" state.
        // The conversation summary merge already preserves the older call's
        // "not_interested" context for the AI.
        callOutcome: undefined,
      };

    } catch (error) {
      console.error(
        "Customer update failed, but Call is already saved:",
        error,
      );

      throw error;
    }
  }

  return updatedCall;
}

module.exports = {
  finalizeCall,
  updateCustomerAfterFinalization,
};