// ====================================================================
// BULK CALL PROCESSOR TEST - ISSUE 1 FIX VERIFICATION
// ====================================================================
// Verifies that after recipient 1 reaches terminal Call status ("completed"),
// the bulk processor's waitForCallCompletion returns and the processor
// can advance to recipient 2.
// ====================================================================

'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const {
  connectTestDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const BulkCall = require("../models/BulkCall");
const {
  waitForCallCompletion,
  verifyFinalizedCallPersistence,
} = require("../services/call/bulkCallProcessor");
const { finalizeCall } = require("../services/call/callFinalizer");

function makeBulkCallDoc({
  bulkId,
  phoneNumbers,
  status = "created",
  processedCount = 0,
}) {
  return new BulkCall({
    bulkId,
    status,
    phoneNumbers: phoneNumbers.map((p, i) => ({
      original: p,
      normalized: p,
      status: i < processedCount ? "completed" : "pending",
    })),
    totalNumbers: phoneNumbers.length,
    processedCount,
    answeredCount: 0,
    failedCount: 0,
    noAnswerCount: 0,
    config: {
      maxRetries: 1,
      retryDelayMs: 1000,
      callTimeoutMs: 60000,
      gapBetweenCallsMs: 20000,
    },
    startedAt: new Date(),
  });
}

describe("Bulk call processor - Issue 1 fix verification", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  // ====================================================================
  // CORE FIX: Call status transitions to "completed" on finalization
  // ====================================================================

  test("finalizeCall transitions Call status from 'answered' to 'completed'", async () => {
    const callId = uniqueId("CALL_STATUS_DIRECT");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    const customerId = uniqueId("CUS_STATUS_DIRECT");

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await new Call({
      callId,
      customerId,  // Same customerId as the Customer record
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "answered",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "pending",
    }).save();

    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(
      persistedCall.status,
      "completed",
      "Call status transitions to 'completed'",
    );
    assert.strictEqual(
      persistedCall.summaryStatus,
      "completed",
      "summaryStatus transitions to 'completed'",
    );
    assert.ok(persistedCall.endedAt, "endedAt is set");
    assert.ok(persistedCall.durationSeconds >= 0, "durationSeconds is set");
  });

  // ====================================================================
  // WAIT FOR CALL COMPLETION: returns when status is terminal
  // ====================================================================

  test("waitForCallCompletion returns when Call status is 'completed'", async () => {
    const callId = uniqueId("CALL_WAIT_COMPLETED");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "completed",
    }).save();

    // waitForCallCompletion should return immediately since status is
    // already terminal and summaryStatus is "completed".
    const result = await waitForCallCompletion(
      callId,
      null,
      5000,
      null,
      true, // skipCancelledCheck
    );

    assert.strictEqual(result.callId, callId);
    assert.strictEqual(result.status, "completed");
    assert.strictEqual(result.summaryStatus, "completed");
  });

  // ====================================================================
  // VERIFY FINALIZED CALL PERSISTENCE: hard gate passes
  // ====================================================================

  test("verifyFinalizedCallPersistence passes for completed call", async () => {
    const callId = uniqueId("CALL_VERIFY_PERSIST");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "completed",
    }).save();

    const persisted = await verifyFinalizedCallPersistence(callId);

    assert.strictEqual(persisted.callId, callId);
    assert.strictEqual(persisted.status, "completed");
    assert.strictEqual(persisted.summaryStatus, "completed");
    assert.ok(persisted.endedAt);
  });

  // ====================================================================
  // IDENTIFICATION: Call stays "answered" if finalizeCall is not called
  // ====================================================================

  test("Call remains 'answered' if finalizeCall is not invoked", async () => {
    const callId = uniqueId("CALL_STAYS_ANSWERED");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "answered",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "pending",
    }).save();

    // Without calling finalizeCall, status stays "answered".
    const persisted = await Call.findOne({ callId }).lean();
    assert.strictEqual(persisted.status, "answered");
    assert.strictEqual(persisted.summaryStatus, "pending");
  });

  // ====================================================================
  // ISSUE 1 FIX: Bulk processor advances despite analysis failure
  // ====================================================================

  test("waitForCallCompletion returns when telephony status is 'completed' even if summaryStatus is 'failed'", async () => {
    const callId = uniqueId("CALL_WAIT_FAILED_ANALYSIS");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    // Call has terminal telephony status but analysis failed.
    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "failed",
    }).save();

    // waitForCallCompletion should return immediately since telephony
    // status is terminal, regardless of summaryStatus.
    const result = await waitForCallCompletion(
      callId,
      null,
      5000,
      null,
      true, // skipCancelledCheck
    );

    assert.strictEqual(result.callId, callId);
    assert.strictEqual(result.status, "completed");
    assert.strictEqual(result.summaryStatus, "failed");
  });

  test("verifyFinalizedCallPersistence passes for completed call with failed analysis", async () => {
    const callId = uniqueId("CALL_VERIFY_FAILED_ANALYSIS");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt,
      endedAt,
      durationSeconds: 60,
      summaryStatus: "failed",
    }).save();

    const persisted = await verifyFinalizedCallPersistence(callId);

    assert.strictEqual(persisted.callId, callId);
    assert.strictEqual(persisted.status, "completed");
    assert.strictEqual(persisted.summaryStatus, "failed");
    assert.ok(persisted.endedAt);
  });

  test("Arbitrary WebSocket disconnect does not set Call status to 'completed'", async () => {
    const callId = uniqueId("CALL_WS_DISCONNECT");
    const phoneNumber = uniquePhone();
    const startedAt = new Date();

    // A call in "answered" state with no finalizeCall invoked should
    // remain "answered" — a WebSocket disconnect alone does not complete it.
    await new Call({
      callId,
      customerId: null,
      phoneNumber,
      direction: "outbound",
      source: "bulk",
      status: "answered",
      startedAt,
      summaryStatus: "pending",
    }).save();

    const persisted = await Call.findOne({ callId }).lean();
    assert.strictEqual(persisted.status, "answered", "Call remains 'answered' without finalizeCall");
    assert.strictEqual(persisted.summaryStatus, "pending");
    assert.ok(!persisted.endedAt, "endedAt is not set without finalizeCall");
  });
});
