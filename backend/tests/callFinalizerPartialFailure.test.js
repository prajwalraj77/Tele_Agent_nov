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

describe("Call finalizer partial failure / recovery (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("retry after partial failure does not double-increment customer counters", async () => {
    const customerId = uniqueId("CUS_PARTIAL");
    const callId = uniqueId("CALL_PARTIAL");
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

    // Simulate a crash AFTER the customer counters were applied but BEFORE the
    // Call was marked completed / projection marked applied.
    await Customer.updateOne(
      { customerId },
      {
        $set: { totalCalls: 1, latestCallId: callId, latestCallAt: endedAt },
        $addToSet: { projectedCallIds: callId },
      },
    );

    // Durable idempotency ledger records that counters were applied.
    await CallIdempotencyLedger.create({
      callId,
      customerId,
      status: "applied",
      appliedAt: new Date(),
    });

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
      "counters must not be double-incremented after crash recovery",
    );
    assert.deepStrictEqual(cust.projectedCallIds, [callId]);
  });

  test("two different calls for the same customer each increment once; re-finalizing one callId is idempotent", async () => {
    const customerId = uniqueId("CUS_TWO");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    const callAId = uniqueId("CALL_TWO_A");
    const callBId = uniqueId("CALL_TWO_B");

    await makeCallDoc({
      callId: callAId,
      customerId,
      phoneNumber,
      endedAt,
      startedAt: endedAt,
    }).save();

    await makeCallDoc({
      callId: callBId,
      customerId,
      phoneNumber,
      endedAt,
      startedAt: endedAt,
    }).save();

    await finalizeCall({
      callId: callAId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    await finalizeCall({
      callId: callBId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    let cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(cust.totalCalls, 2, "two different calls must increment twice");
    assert.deepStrictEqual(cust.projectedCallIds.sort(), [callAId, callBId]);

    // Re-finalizing callA (duplicate webhook) must not increment again.
    await finalizeCall({
      callId: callAId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      cust.totalCalls,
      2,
      "re-finalizing an already-projected callId must not double-increment",
    );
    assert.deepStrictEqual(cust.projectedCallIds.sort(), [callAId, callBId]);
  });
});

