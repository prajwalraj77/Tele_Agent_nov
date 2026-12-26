'use strict';

const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, clearTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const BulkCall = require("../models/BulkCall");
const { getDashboardStats } = require("../controllers/callController");

// Mock req/res for controller testing.
function makeMockReq(query = {}) {
  return { query };
}

function makeMockRes() {
  let statusCode = 200;
  let body = null;
  return {
    status(code) { statusCode = code; return this; },
    json(data) { body = data; return this; },
    get status() { return statusCode; },
    get body() { return body; },
  };
}

function makeCallDoc({ callId, customerId, phoneNumber, status, direction, startedAt, endedAt }) {
  return new Call({
    callId,
    customerId,
    phoneNumber,
    direction: direction || "outbound",
    source: "single",
    status: status || "completed",
    startedAt: startedAt || new Date(),
    endedAt: endedAt || new Date(),
    durationSeconds: 60,
    summaryStatus: "completed",
  });
}

function makeBulkCallDoc({ bulkId, status }) {
  return new BulkCall({
    bulkId,
    name: "Test Campaign",
    phoneNumbers: [{ original: "+919999999999", normalized: "+919999999999", status: "pending" }],
    totalNumbers: 1,
    config: {},
    status: status || "completed",
  });
}

describe("Dashboard stats API (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  test("returns zero stats on empty database", async () => {
    const req = makeMockReq();
    const res = makeMockRes();

    await getDashboardStats(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    const s = res.body.stats;
    assert.strictEqual(s.totalCalls, 0);
    assert.strictEqual(s.completedCalls, 0);
    assert.strictEqual(s.failedCalls, 0);
    assert.strictEqual(s.answeredCalls, 0);
    assert.strictEqual(s.missedCalls, 0);
    assert.strictEqual(s.inboundCalls, 0);
    assert.strictEqual(s.outboundCalls, 0);
    assert.strictEqual(s.totalCustomers, 0);
    assert.strictEqual(s.interestedCustomers, 0);
    assert.strictEqual(s.notInterestedCustomers, 0);
    assert.strictEqual(s.activeCampaigns, 0);
    assert.strictEqual(s.completedCampaigns, 0);
  });

  test("returns accurate counts across more than 50 records", async () => {
    const customerId = uniqueId("CUS_STATS");
    const now = Date.now();

    // Create 70 calls (more than the previous 50-record limit).
    for (let i = 0; i < 70; i++) {
      const status = i < 30 ? "completed" : i < 50 ? "failed" : i < 60 ? "answered" : "no_answer";
      const direction = i < 35 ? "outbound" : "inbound";
      await makeCallDoc({
        callId: uniqueId("CALL_STATS"),
        customerId,
        phoneNumber: uniquePhone(),
        status,
        direction,
        startedAt: new Date(now + i * 1000),
        endedAt: new Date(now + i * 1000 + 60000),
      }).save();
    }

    // Create customers with various interest scores.
    await Customer.create({
      customerId,
      phoneNumber: uniquePhone(),
      interestScore: 80,
      interestStatus: "interested",
      totalCalls: 0,
    });
    await Customer.create({
      customerId: uniqueId("CUS_STATS2"),
      phoneNumber: uniquePhone(),
      interestScore: 0,
      interestStatus: "not_interested",
      totalCalls: 0,
    });
    await Customer.create({
      customerId: uniqueId("CUS_STATS3"),
      phoneNumber: uniquePhone(),
      interestScore: 30,
      interestStatus: "uncertain",
      totalCalls: 0,
    });

    // Create campaigns.
    await makeBulkCallDoc({ bulkId: uniqueId("BULK_STATS1"), status: "running" }).save();
    await makeBulkCallDoc({ bulkId: uniqueId("BULK_STATS2"), status: "completed" }).save();
    await makeBulkCallDoc({ bulkId: uniqueId("BULK_STATS3"), status: "completed" }).save();

    const req = makeMockReq();
    const res = makeMockRes();

    await getDashboardStats(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    const s = res.body.stats;

    assert.strictEqual(s.totalCalls, 70, "totalCalls must be 70");
    assert.strictEqual(s.completedCalls, 30, "completedCalls must be 30");
    assert.strictEqual(s.failedCalls, 20, "failedCalls must be 20");
    assert.strictEqual(s.answeredCalls, 40, "answeredCalls must be 40 (30 completed + 10 answered)");
    assert.strictEqual(s.missedCalls, 10, "missedCalls must be 10 (no_answer only)");
    assert.strictEqual(s.inboundCalls, 35, "inboundCalls must be 35");
    assert.strictEqual(s.outboundCalls, 35, "outboundCalls must be 35");
    assert.strictEqual(s.totalCustomers, 3, "totalCustomers must be 3");
    assert.strictEqual(s.interestedCustomers, 1, "interestedCustomers must be 1");
    assert.strictEqual(s.notInterestedCustomers, 1, "notInterestedCustomers must be 1");
    assert.strictEqual(s.activeCampaigns, 1, "activeCampaigns must be 1");
    assert.strictEqual(s.completedCampaigns, 2, "completedCampaigns must be 2");
  });

  test("does not count technical failures as missed calls", async () => {
    const customerId = uniqueId("CUS_STATS_FAIL");
    await makeCallDoc({
      callId: uniqueId("CALL_STATS_FAIL"),
      customerId,
      phoneNumber: uniquePhone(),
      status: "failed",
      direction: "outbound",
    }).save();

    await makeCallDoc({
      callId: uniqueId("CALL_STATS_NOANS"),
      customerId,
      phoneNumber: uniquePhone(),
      status: "no_answer",
      direction: "outbound",
    }).save();

    const req = makeMockReq();
    const res = makeMockRes();

    await getDashboardStats(req, res);

    assert.strictEqual(res.status, 200);
    const s = res.body.stats;
    assert.strictEqual(s.failedCalls, 1, "failedCalls must be 1");
    assert.strictEqual(s.missedCalls, 1, "missedCalls must be 1 (no_answer only, not failed)");
    assert.strictEqual(s.totalCalls, 2, "totalCalls must be 2");
  });
});
