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

describe("Customer recent-calls retention (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("after 25 finalized calls, Customer retains exactly 20 recentCalls and all 25 Call records remain", async () => {
    const customerId = uniqueId("CUS_RETAIN");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
      recentCalls: [],
    });

    const callIds = [];
    const now = Date.now();

    for (let i = 0; i < 25; i++) {
      const callId = uniqueId("CALL_RETAIN");
      callIds.push(callId);
      const endedAt = new Date(now + i * 60000);
      const startedAt = new Date(endedAt.getTime() - 60000);

      await makeCallDoc({
        callId,
        customerId,
        phoneNumber,
        endedAt,
        startedAt,
      }).save();

      await finalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });
    }

    const allCalls = await Call.find({ customerId });
    assert.strictEqual(allCalls.length, 25, "all 25 Call records must remain");

    const cust = await Customer.findOne({ customerId }).lean();
    assert.ok(cust, "customer must exist");
    assert.ok(Array.isArray(cust.recentCalls), "recentCalls must be an array");
    assert.strictEqual(
      cust.recentCalls.length,
      20,
      "Customer must retain exactly the latest 20 recentCalls",
    );

    const retainedCallIds = cust.recentCalls.map((e) => e.callId).sort();
    const expectedLatest20 = callIds.slice(5).sort();
    assert.deepStrictEqual(
      retainedCallIds,
      expectedLatest20,
      "recentCalls must contain exactly the latest 20 callIds",
    );

    assert.strictEqual(
      cust.totalCalls,
      25,
      "totalCalls must reflect all 25 calls",
    );
    assert.strictEqual(
      cust.projectedCallIds.length,
      25,
      "projectedCallIds must contain all 25 projected callIds",
    );
  });

  test("projectedCallIds growth is bounded (trimmed to last 100)", async () => {
    const customerId = uniqueId("CUS_TRIM");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId,
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
      recentCalls: [],
    });

    const now = Date.now();

    for (let i = 0; i < 120; i++) {
      const callId = uniqueId("CALL_TRIM");
      const endedAt = new Date(now + i * 1000);

      await makeCallDoc({
        callId,
        customerId,
        phoneNumber,
        endedAt,
        startedAt: endedAt,
      }).save();

      await finalizeCall({
        callId,
        phoneNumber,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });
    }

    const cust = await Customer.findOne({ customerId }).lean();
    assert.ok(
      cust.projectedCallIds.length <= 100,
      `projectedCallIds must not grow indefinitely (got ${cust.projectedCallIds.length})`,
    );
  });
});

