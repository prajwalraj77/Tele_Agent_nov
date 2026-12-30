'use strict';

const mongoose = require("mongoose");
const { test, describe, before, after, afterEach } = require("node:test");
const assert = require("assert");

const { connectSuiteDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");
const { finalizeCall } = require("../services/call/callFinalizer");

function makeCallDoc({ callId, customerId, phoneNumber, endedAt, startedAt }) {
  return new Call({
    callId,
    customerId,
    phoneNumber,
    direction: "outbound",
    source: "bulk",
    status: "created",
    startedAt,
    endedAt: null,
    durationSeconds: 0,
    summaryStatus: "pending",
    finalizationClaimed: false,
    customerProjectionApplied: false,
  });
}

describe("Call finalizer idempotency (test DB)", () => {
  before(async () => {
    await connectSuiteDb("finalizer");
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  after(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
    await disconnectTestDb();
  });

  afterEach(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  test("finalizeCall twice for same callId increments customer counters exactly once", async () => {
    const customerId = uniqueId("CUS_IDEMPOTENT");
    const callId = uniqueId("CALL_IDEMPOTENT");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      name: "Test Customer",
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
    }).save();

    // Empty conversation avoids the AI analysis path (no real AI call).
    const result1 = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result1.summaryStatus, "completed");
    assert.strictEqual(result1.customerProjectionApplied, true);

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    const custAfterFirst = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(custAfterFirst.totalCalls, 1);
    assert.ok(custAfterFirst.projectedCallIds.includes(callId));

    // Second finalization (duplicate webhook / retry) must be an idempotent
    // no-op and must not increment counters again.
    const result2 = await finalizeCall({
      callId,
      phoneNumber,
      conversation: [],
      reason: "stop",
      callOutcome: null,
    });

    assert.strictEqual(result2.summaryStatus, "completed");

    const custAfterSecond = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      custAfterSecond.totalCalls,
      1,
      "totalCalls must not be incremented a second time",
    );
    assert.deepStrictEqual(custAfterSecond.projectedCallIds, [callId]);
  });
});

