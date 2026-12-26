const mongoose = require("mongoose");
const {
  analyzeCall,
  buildCustomerConversationProfile,
} = require("../callAnalysis");

const {
  getCallById,
  updateCall,
  updateCallByExternalSid,
  updateExistingCall,
} = require("../callService");

const {
  findOrCreateCustomerByPhoneNumber,
  updateCustomerAfterCall,
} = require("../customerService");

const CallIdempotencyLedger = require("../../models/CallIdempotencyLedger");

const Customer = require("../../models/Customer");

const Call = require("../../models/Call");

const VALID_OUTCOMES = [
  "completed",
  "failed",
  "callback_requested",
  "not_interested",
  "demo_visit_confirmed",
  "no_response",
];

async function buildCallSummary(call) {
  const {
    callId,
    customerId,
    customerName,
    phoneNumber,
    direction,
    source,
    summaryStatus,
    interestStatus,
    interestScore,
    callOutcome,
    followUpRequired,
    followUpDate,
    callbackReason,
    nextAction,
  } = call;

  const summaryParts = [];

  summaryParts.push(`Customer ID: ${callId}`);

  if (customerName) {
    summaryParts.push(`Customer Name: ${customerName}`);
  }

  if (phoneNumber) {
    summaryParts.push(`Phone Number: ${phoneNumber}`);
  }

  summaryParts.push(`Direction: ${direction}`);
  summaryParts.push(`Source: ${source}`);

  if (summaryStatus) {
    summaryParts.push(`Summary Status: ${summaryStatus}`);
  }

  if (interestStatus) {
    summaryParts.push(`Interest Status: ${interestStatus}`);
  }

  if (interestScore !== null && interestScore !== undefined) {
    summaryParts.push(`Interest Score: ${interestScore}`);
  }

  if (callOutcome) {
    summaryParts.push(`Call Outcome: ${callOutcome}`);
  }

  if (followUpRequired) {
    summaryParts.push(`Follow-Up Required: Yes`);
    if (followUpDate) {
      summaryParts.push(`Follow-Up Date: ${followUpDate}`);
    }
    if (callbackReason) {
      summaryParts.push(`Callback Reason: ${callbackReason}`);
    }
  }

  if (nextAction) {
    summaryParts.push(`Next Action: ${nextAction}`);
  }

  return summaryParts.join("\n");
}

// Poll timeout for crash recovery: if another process has the ledger in
// "applied" state but hasn't completed within this window, assume it
// crashed and take over analysis.
const LEDGER_APPLIED_POLL_TIMEOUT_MS = 10000;
const LEDGER_POLL_INTERVAL_MS = 500;

async function finalizeCall({
  callId,
  customerId,
  customerName,
  phoneNumber,
  direction,
  source,
  summaryStatus,
  interestStatus,
  interestScore,
  callOutcome,
  followUpRequired,
  followUpDate,
  callbackReason,
  nextAction,
  conversation = [],
} = {}) {
  const call = await Call.findOne({ callId }).lean();
  if (!call) {
    throw new Error(`Call ${callId} not found`);
  }

  let ledger;
  try {
    ledger = await CallIdempotencyLedger.create({
      callId,
      customerId: call.customerId,
      status: "pending",
    });
  } catch (err) {
    if (err.code === 11000) {
      ledger = await CallIdempotencyLedger.findOne({ callId }).lean();
      if (!ledger) {
        throw new Error(`Ledger creation failed for ${callId}`);
      }
      if (ledger.status === "completed") {
        return await Call.findOne({ callId }).lean();
      }
    } else {
      throw err;
    }
  }

  if (ledger.status === "completed") {
    return await Call.findOne({ callId }).lean();
  }

  const endedAt = new Date();
  const durationSeconds = call.startedAt
    ? Math.max(0, Math.floor((endedAt.getTime() - call.startedAt.getTime()) / 1000))
    : 0;

  // ====================================================================
  // STEP 1: Persist telephony completion first.
  // A successfully ended call must not remain "answered" merely because
  // post-call analysis fails. status/endedAt/durationSeconds are set
  // before analyzeCall() is invoked so that telephony completion is
  // durable even if analysis errors out.
  // ====================================================================

  if (call.status !== "completed") {
    await Call.updateOne(
      { callId },
      {
        $set: {
          status: "completed",
          endedAt,
          durationSeconds,
        },
      },
    );
  }

  // Persist conversation if present.
  if (conversation && conversation.length > 0) {
    await Call.updateOne(
      { callId },
      { $set: { conversation } }
    );
  }

  // Try to claim analysis ownership by transitioning ledger "pending" ->
  // "applied". Only the winner runs analyzeCall() and updateCustomerAfterCall().
  const ledgerApplied = await CallIdempotencyLedger.findOneAndUpdate(
    { callId, status: "pending" },
    { $set: { status: "applied", appliedAt: new Date() } },
    { returnDocument: "after" }
  ).lean();

  let amOwner = !!ledgerApplied;
  let isOriginalOwner = amOwner;

  if (!amOwner) {
    // Another process owns analysis. Poll for ledger "completed" (normal
    // concurrent case) or timeout and take over (crash recovery).
    const startedWaitingAt = Date.now();
    while (true) {
      const existingLedger = await CallIdempotencyLedger.findOne({
        callId,
      }).lean();

      if (existingLedger?.status === "completed") {
        return await Call.findOne({ callId }).lean();
      }

      if (existingLedger?.status === "applied") {
        const elapsed = Date.now() - startedWaitingAt;
        if (elapsed >= LEDGER_APPLIED_POLL_TIMEOUT_MS) {
          // Timeout: assume owner crashed. Take over analysis, but do NOT
          // re-run updateCustomerAfterCall — it may have already run.
          amOwner = true;
          isOriginalOwner = false;
          break;
        }
        await new Promise((r) => setTimeout(r, LEDGER_POLL_INTERVAL_MS));
        continue;
      }

      // Unexpected ledger state; fall through to analysis.
      amOwner = true;
      break;
    }
  }

  // ====================================================================
  // STEP 2: Run post-call analysis independently.
  // On success: summaryStatus: "completed" + analysis results + customer update.
  // On failure: summaryStatus: "failed" + safe error metadata.
  // Telephony status is never reverted.
  // ====================================================================

  let analysis;
  let analysisError = null;

  try {
    analysis = await analyzeCall(conversation);
  } catch (err) {
    analysisError = err;
    analysis = null;
  }

  const summary = await buildCallSummary(call);

  if (analysisError) {
    await Call.updateOne(
      { callId },
      {
        $set: {
          summary,
          summaryStatus: "failed",
          analysisError: analysisError.message,
          analysisFailedAt: new Date(),
          customerProjectionApplied: true,
        },
      },
    );
  } else {
    if (call.customerId && isOriginalOwner) {
      const conversationSummary = analysis?.summary || "No conversation recorded.";
      const conversationRate = analysis?.conversationRate || 0;

      await updateCustomerAfterCall(
        call.customerId,
        analysis,
        call,
        conversationSummary,
        conversationRate
      );
    }

    await Call.updateOne(
      { callId },
      {
        $set: {
          summary,
          interestStatus: analysis?.interestStatus,
          interestScore: analysis?.interestScore,
          callOutcome: analysis?.callOutcome,
          followUpRequired: analysis?.followUpRequired,
          followUpDate: analysis?.followUpDate,
          callbackReason: analysis?.callbackReason,
          nextAction: analysis?.nextAction,
          summaryStatus: "completed",
          customerProjectionApplied: true,
        },
      },
    );
  }

  await CallIdempotencyLedger.updateOne(
    { callId },
    { $set: { status: "completed" } }
  );

  return await Call.findOne({ callId }).lean();
}

module.exports = {
  finalizeCall,
  buildCallSummary,
};
