'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const { updateCustomerAfterCall } = require("../services/customerService");

describe("Customer cumulative interest scoring (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test("explicit not_interested sets interestScore to zero", async () => {
    const customerId = uniqueId("CUS_SCORE_NI");
    const callId = uniqueId("CALL_SCORE_NI");

    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      totalCalls: 0,
      interestScore: 80,
      interestStatus: "interested",
      projectedCallIds: [],
    });

    const result = await updateCustomerAfterCall(
      customerId,
      { interestStatus: "not_interested", interestScore: 0, callOutcome: "not_interested", summary: "rejected" },
      { callId, direction: "outbound", endedAt: new Date(), callOutcome: "not_interested" },
      "summary",
      50,
    );

    assert.ok(result, "update should apply");
    assert.strictEqual(result.interestScore, 0);
    assert.strictEqual(result.interestStatus, "not_interested");

    const persisted = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(persisted.interestScore, 0);
  });

  test("no_response never reduces existing interestScore", async () => {
    const customerId = uniqueId("CUS_SCORE_NR");
    const callId = uniqueId("CALL_SCORE_NR");

    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      totalCalls: 0,
      interestScore: 70,
      interestStatus: "interested",
      projectedCallIds: [],
    });

    const result = await updateCustomerAfterCall(
      customerId,
      { interestStatus: "uncertain", interestScore: 30, callOutcome: "no_response", summary: "no answer" },
      { callId, direction: "outbound", endedAt: new Date(), callOutcome: "no_response" },
      "summary",
      50,
    );

    assert.ok(result);
    assert.strictEqual(
      result.interestScore,
      70,
      "no_response must not reduce existing interestScore",
    );

    const persisted = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(persisted.interestScore, 70);
  });

  test("interested call cumulatively raises interestScore toward call level", async () => {
    const customerId = uniqueId("CUS_SCORE_UP");
    const callId = uniqueId("CALL_SCORE_UP");

    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      totalCalls: 0,
      interestScore: 30,
      interestStatus: "uncertain",
      projectedCallIds: [],
    });

    const result = await updateCustomerAfterCall(
      customerId,
      { interestStatus: "interested", interestScore: 70, callOutcome: "normal", summary: "exploring" },
      { callId, direction: "outbound", endedAt: new Date(), callOutcome: "normal" },
      "summary",
      50,
    );

    assert.ok(result);
    // 30 + (70-30)*0.4 = 30 + 16 = 46
    assert.strictEqual(result.interestScore, 46);
    assert.ok(result.interestScore > 30, "interested call should raise interestScore");
  });

  test("cumulative scoring stays within 0-100 bounds", async () => {
    const customerId = uniqueId("CUS_SCORE_BOUND");
    const callId = uniqueId("CALL_SCORE_BOUND");

    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      totalCalls: 0,
      interestScore: 95,
      interestStatus: "interested",
      projectedCallIds: [],
    });

    const result = await updateCustomerAfterCall(
      customerId,
      { interestStatus: "interested", interestScore: 70, callOutcome: "demo_visit_confirmed", summary: "demo" },
      { callId, direction: "outbound", endedAt: new Date(), callOutcome: "demo_visit_confirmed" },
      "summary",
      50,
    );

    assert.ok(result);
    assert.ok(result.interestScore <= 100, "interestScore must not exceed 100");
    assert.ok(
      result.interestScore >= 95,
      "demo visit with lower call score must not reduce a high existing score",
    );
  });

  test("no previous interestScore starts from neutral 50", async () => {
    const customerId = uniqueId("CUS_SCORE_NEW");
    const callId = uniqueId("CALL_SCORE_NEW");

    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      totalCalls: 0,
      interestScore: null,
      interestStatus: null,
      projectedCallIds: [],
    });

    const result = await updateCustomerAfterCall(
      customerId,
      { interestStatus: "interested", interestScore: 70, callOutcome: "normal", summary: "exploring" },
      { callId, direction: "outbound", endedAt: new Date(), callOutcome: "normal" },
      "summary",
      50,
    );

    assert.ok(result);
    // 50 + (70-50)*0.4 = 50 + 8 = 58
    assert.strictEqual(result.interestScore, 58);
  });
});

