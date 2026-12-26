'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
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

describe("Call finalizer concurrency (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("two concurrent finalizeCall for same callId increment counters once", async () => {
    const customerId = uniqueId("CUS_CONCURRENT");
    const callId = uniqueId("CALL_CONCURRENT");
    const phoneNumber = uniquePhone();
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 60000);

    await Customer.create({
      customerId,
      name: "Concurrent Customer",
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

    const [result1, result2] = await Promise.all([
      finalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      }),
      finalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      }),
    ]);

    assert.strictEqual(result1.summaryStatus, "completed");
    assert.strictEqual(result2.summaryStatus, "completed");

    const persistedCall = await Call.findOne({ callId }).lean();
    assert.strictEqual(persistedCall.summaryStatus, "completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true);

    const cust = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(
      cust.totalCalls,
      1,
      "totalCalls must be incremented exactly once despite concurrent finalization",
    );
    assert.deepStrictEqual(cust.projectedCallIds, [callId]);
  });
});

