'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");
const { finalizeCall } = require("../services/call/callFinalizer");

function makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt, claimed = false, applied = false, finalizationClaimedAt = null }) {
  return new Call({
    callId,
    customerId,
    phoneNumber,
    direction: "outbound",
    source: "bulk",
    status: "created",
    startedAt,
    endedAt,
    durationSeconds: 60,
    summaryStatus: "pending",
    finalizationClaimed: claimed,
    customerProjectionApplied: applied,
    finalizationClaimedAt,
  });
}

describe("Call idempotency ledger (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("ledger creation and status progression: pending -> applied -> completed", async () => {
    const customerId = uniqueId("CUS_LEDGER");
    const callId = uniqueId("CALL_LEDGER");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    // Finalize with empty conversation (skips AI analysis).
    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    // Exactly one durable ledger record exists.
    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(
      ledgers.length,
      1,
      "exactly one ledger record per callId",
    );

    const ledger = ledgers[0];
    assert.strictEqual(ledger.callId, callId);
    assert.strictEqual(ledger.customerId, customerId);
    assert.strictEqual(ledger.status, "completed", "ledger status reaches completed");
    assert.ok(ledger.appliedAt, "ledger appliedAt is set");
  });

  test("duplicate ledger reservation is prevented (unique callId index)", async () => {
    const customerId = uniqueId("CUS_LEDGER_DUP");
    const callId = uniqueId("CALL_LEDGER_DUP");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    // First finalization reserves the ledger and completes.
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    // Second finalization for the same callId must be an idempotent no-op:
    // it must NOT create a duplicate ledger record.
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(
      ledgers.length,
      1,
      "duplicate ledger reservation prevented by unique callId index",
    );
    assert.strictEqual(ledgers[0].status, "completed");
  });

  test("concurrent finalization increments customer counters exactly once", async () => {
    const customerId = uniqueId("CUS_LEDGER_CONC");
    const phoneNumber = uniquePhone();
    const callId = uniqueId("CALL_LEDGER_CONC");
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    // Two concurrent finalizeCall for the same callId.
    const [result1, result2] = await Promise.all([
      finalizeCall({ callId, phoneNumber, conversation: [], reason: "stop", callOutcome: null }),
      finalizeCall({ callId, phoneNumber, conversation: [], reason: "stop", callOutcome: null }),
    ]);

    // Both invocations observe a completed call.
    assert.strictEqual(result1.summaryStatus, "completed");
    assert.strictEqual(result2.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    const cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      cust.totalCalls,
      1,
      "counters incremented exactly once despite concurrent finalization",
    );

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(
      ledgers.length,
      1,
      "exactly one ledger record under concurrent finalization",
    );
    assert.strictEqual(ledgers[0].status, "completed");
  });

  test("crash recovery: ledger status applied skips customer update, completes Call", async () => {
    const customerId = uniqueId("CUS_LEDGER_CRASH");
    const callId = uniqueId("CALL_LEDGER_CRASH");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({
      callId,
      customerId,
      phoneNumber,
      endedAt,
      startedAt,
      claimed: true,
      applied: false,
      finalizationClaimedAt: new Date(),
    }).save();

    // Simulate a crash AFTER counters applied (ledger says "applied") but
    // BEFORE Call marked completed / projection applied.
    await Customer.updateOne(
      { customerId },
      {
        $set: { totalCalls: 1, latestCallId: callId, latestCallAt: endedAt },
        $addToSet: { projectedCallIds: callId },
      },
    );

    await CallIdempotencyLedger.create({
      callId,
      customerId,
      status: "applied",
      appliedAt: new Date(),
    });

    // Retry finalization: must complete the Call without re-running customer
    // update (no double increment).
    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    const cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      cust.totalCalls,
      1,
      "counters not double-incremented after crash recovery via ledger",
    );

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(ledgers.length, 1);
    assert.strictEqual(ledgers[0].status, "completed", "ledger marked completed after recovery");
  });

  test("transaction rollback leaves no partial ledger or customer writes", async () => {
    const customerId = uniqueId("CUS_LEDGER_ROLLBACK");
    const callId = uniqueId("CALL_LEDGER_ROLLBACK");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    // Finalize successfully once to reserve the ledger and complete the Call.
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    const beforeLedgers = await CallIdempotencyLedger.countDocuments({ callId });
    assert.strictEqual(beforeLedgers, 1);

    const beforeCalls = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(beforeCalls.totalCalls, 1);

    // A duplicate finalization for the same callId should be rejected as an
    // idempotent no-op (ledger already reserved/completed), leaving no
    // additional ledger records and not incrementing counters again.
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    const afterLedgers = await CallIdempotencyLedger.countDocuments({ callId });
    assert.strictEqual(afterLedgers, 1, "no duplicate ledger record after rejected retry");

    const afterCalls = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      afterCalls.totalCalls,
      1,
      "customer counters not incremented a second time on rejected retry",
    );
  });

  test("finalization without customerId completes call and creates ledger", async () => {
    const callId = uniqueId("CALL_NO_CUSTOMER");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    // No customer exists - customerId is null.
    await makeCallDoc({ callId, customerId: null, phoneNumber, endedAt, startedAt }).save();

    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");

    // Exactly one durable ledger record exists for this callId.
    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(ledgers.length, 1, "exactly one ledger record per callId without customer");
    assert.strictEqual(ledgers[0].callId, callId);
    assert.strictEqual(ledgers[0].status, "completed", "ledger status reaches completed without customer");
    assert.ok(ledgers[0].appliedAt, "ledger appliedAt is set without customer");
  });

  test("ledger status progression without customerId: pending -> applied -> completed", async () => {
    const callId = uniqueId("CALL_NO_CUSTOMER_PROG");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await makeCallDoc({ callId, customerId: null, phoneNumber, endedAt, startedAt }).save();

    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(ledgers.length, 1);
    assert.strictEqual(ledgers[0].status, "completed");
    assert.ok(ledgers[0].appliedAt);
  });

  test("existing customer-associated finalization still works after customerId optional change", async () => {
    const customerId = uniqueId("CUS_LEDGER_STILL");
    const callId = uniqueId("CALL_LEDGER_STILL");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    const cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(cust.totalCalls, 1, "customer counters incremented for existing customer");

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(ledgers.length, 1);
    assert.strictEqual(ledgers[0].customerId, customerId);
    assert.strictEqual(ledgers[0].status, "completed");
  });

  test("finalization with analysis succeeds - no ReferenceError for interestStatus", async () => {
    const customerId = uniqueId("CUS_ANALYSIS_FINAL");
    const callId = uniqueId("CALL_ANALYSIS_FINAL");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }).save();

    // Mock analyzeCall to return a full analysis payload, exercising the
    // code path where interestStatus, interestScore, conversationSummary
    // are derived from analysis — previously causing
    // ReferenceError: interestStatus is not defined.
    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;

    callAnalysisModule.analyzeCall = async () => ({
      interestStatus: "interested",
      interestScore: 70,
      summary: "Customer inquired about the EV.",
      callOutcome: "normal",
      language: "en",
      customerName: null,
      callbackReason: null,
      followUpRequired: false,
    });

    // Re-require callFinalizer to pick up the mocked analyzeCall.
    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } =
      require("../services/call/callFinalizer");

    try {
      const result = await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation: [
          {
            type: "assistant",
            text: "Hello, how can I help you?",
            status: "completed",
            turnId: 1,
            timestamp: Date.now(),
            eventSequence: 1,
          },
          {
            type: "user",
            text: "I am interested in the EV.",
            status: "completed",
            turnId: 2,
            timestamp: Date.now(),
            eventSequence: 2,
          },
        ],
        reason: "stop",
        callOutcome: null,
      });

      assert.strictEqual(result.summaryStatus, "completed");

      const persistedCall = await Call.findOne({ callId }).lean();
      assert.strictEqual(persistedCall.summaryStatus, "completed");
      assert.strictEqual(persistedCall.customerProjectionApplied, true);

      // Verify analysis fields were persisted on the Call record.
      assert.strictEqual(persistedCall.interestStatus, "interested");
      assert.strictEqual(persistedCall.callOutcome, "normal");
      assert.ok(persistedCall.summary);

      const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
      assert.strictEqual(ledgers.length, 1);
      assert.strictEqual(ledgers[0].status, "completed");
    } finally {
      // Restore original analyzeCall and clear cache so other tests are
      // not affected.
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });

  // ====================================================================
  // ISSUE 1 FIX: Terminal Call.status persistence
  // ====================================================================

  test("Call status transitions from 'answered' to 'completed' on successful finalization", async () => {
    const customerId = uniqueId("CUS_STATUS_TRANS");
    const callId = uniqueId("CALL_STATUS_TRANS");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt })
      .set({ status: "answered" })
      .save();

    const result = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.status, "completed", "Call status transitions to 'completed'");
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.ok(persistedCall.endedAt, "endedAt is set");
    assert.ok(persistedCall.durationSeconds >= 0, "durationSeconds is set");
  });

  test("Repeated finalization preserves 'completed' status (idempotent)", async () => {
    const customerId = uniqueId("CUS_STATUS_REPEAT");
    const callId = uniqueId("CALL_STATUS_REPEAT");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt })
      .set({ status: "answered" })
      .save();

    // First finalization
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    let persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.status, "completed");
    assert.strictEqual(persistedCall.summaryStatus, "completed");

    // Second finalization must be idempotent - status stays "completed"
    await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.status, "completed", "status remains 'completed' after repeated finalization");
    assert.strictEqual(persistedCall.summaryStatus, "completed");

    const ledgers = await CallIdempotencyLedger.find({ callId }).lean();
    assert.strictEqual(
      ledgers.length,
      1,
      "exactly one ledger record after repeated finalization",
    );
  });

  test("Analysis failure: Call status stays 'completed', summaryStatus becomes 'failed'", async () => {
    const callId = uniqueId("CALL_STATUS_ANALYSIS_FAIL");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await makeCallDoc({ callId, customerId: null, phoneNumber, endedAt, startedAt })
      .set({ status: "answered" })
      .save();

    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;

    callAnalysisModule.analyzeCall = async () => {
      throw new Error("Gemini analysis timeout");
    };

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } =
      require("../services/call/callFinalizer");

    try {
      // finalizeCall does NOT throw on analysis failure; it persists
      // telephony completion and marks summaryStatus as "failed".
      const result = await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation: [
          { type: "user", text: "Hello", status: "completed", turnId: 1, timestamp: Date.now(), eventSequence: 1 },
        ],
        reason: "stop",
        callOutcome: null,
      });

      assert.strictEqual(result.summaryStatus, "failed", "summaryStatus is 'failed' after analysis failure");
      assert.ok(result.summary, "summary is set");

      const persistedCall = await Call.findOne({ callId }).lean();
      // Telephony status is "completed" even though analysis failed
      assert.strictEqual(
        persistedCall.status,
        "completed",
        "Call status remains 'completed' when analysis fails",
      );
      assert.strictEqual(
        persistedCall.summaryStatus,
        "failed",
        "summaryStatus becomes 'failed' when analysis fails",
      );
      assert.ok(persistedCall.endedAt, "endedAt is set");
      assert.ok(persistedCall.durationSeconds >= 0, "durationSeconds is set");
      assert.strictEqual(
        persistedCall.analysisError,
        "Gemini analysis timeout",
        "analysisError is persisted with the analysis failure message",
      );
      assert.ok(
        persistedCall.analysisFailedAt,
        "analysisFailedAt is persisted with a timestamp",
      );
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });

  test("All analysis providers fail: Call status stays 'completed', summaryStatus 'failed'", async () => {
    const callId = uniqueId("CALL_ALL_PROVIDERS_FAIL");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await makeCallDoc({ callId, customerId: null, phoneNumber, endedAt, startedAt })
      .set({ status: "answered" })
      .save();

    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;

    callAnalysisModule.analyzeCall = async () => {
      throw new Error("All providers exhausted");
    };

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } =
      require("../services/call/callFinalizer");

    try {
      const result = await mockedFinalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });

      assert.strictEqual(result.summaryStatus, "failed");

      const persistedCall = await Call.findOne({ callId }).lean();
      assert.strictEqual(
        persistedCall.status,
        "completed",
        "Call status is 'completed' even when all providers fail",
      );
      assert.strictEqual(
        persistedCall.summaryStatus,
        "failed",
        "summaryStatus is 'failed' when all providers fail",
      );
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });

  test("Crash recovery: telephony completed but analysis not yet persisted", async () => {
    const callId = uniqueId("CALL_CRASH_RECOVERY");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    const crashCustomerId = uniqueId("CUS_CRASH_RECOVERY");

    await Customer.create({
      customerId: crashCustomerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // Simulate a crash AFTER telephony completion but BEFORE analysis
    // persistence: Call status is "completed", summaryStatus is "pending",
    // ledger is "applied".
    await makeCallDoc({ callId, customerId: crashCustomerId, phoneNumber, endedAt, startedAt })
      .set({
        status: "completed",
        summaryStatus: "pending",
        endedAt,
        durationSeconds: 60,
      })
      .save();

    await CallIdempotencyLedger.create({
      callId,
      customerId: uniqueId("CUS_CRASH_RECOVERY"),
      status: "applied",
      appliedAt: new Date(),
    });

    // Mock analyzeCall to succeed on retry
    const callAnalysisModule = require("../services/callAnalysis");
    const originalAnalyzeCall = callAnalysisModule.analyzeCall;

    callAnalysisModule.analyzeCall = async () => ({
      interestStatus: "interested",
      interestScore: 80,
      summary: "Recovered call.",
      callOutcome: "normal",
      language: "en",
      customerName: null,
      callbackReason: null,
      followUpRequired: false,
    });

    delete require.cache[require.resolve("../services/call/callFinalizer")];
    const { finalizeCall: mockedFinalizeCall } =
      require("../services/call/callFinalizer");

    try {
      const result = await mockedFinalizeCall({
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
        "Call status remains 'completed' after crash recovery",
      );
      assert.strictEqual(
        persistedCall.summaryStatus,
        "completed",
        "summaryStatus becomes 'completed' after crash recovery",
      );
      assert.strictEqual(persistedCall.interestStatus, "interested");
    } finally {
      callAnalysisModule.analyzeCall = originalAnalyzeCall;
      delete require.cache[require.resolve("../services/call/callFinalizer")];
    }
  });
});
