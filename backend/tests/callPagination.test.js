'use strict';

const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("assert");

const { connectTestDb, disconnectTestDb, clearTestDb, uniqueId, uniquePhone } = require("./testDbHelper");
const Call = require("../models/Call");
const { getCalls } = require("../controllers/callController");

function makeCallDoc({ callId, customerId, phoneNumber, status, direction, startedAt }) {
  return new Call({
    callId,
    customerId,
    phoneNumber,
    direction: direction || "outbound",
    source: "single",
    status: status || "completed",
    startedAt: startedAt || new Date(),
    endedAt: new Date(),
    durationSeconds: 60,
    summaryStatus: "completed",
  });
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

describe("Call history pagination (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  test("returns first page with pagination metadata", async () => {
    const customerId = uniqueId("CUS_PAG");
    const now = Date.now();

    // Create 25 calls.
    for (let i = 0; i < 25; i++) {
      await makeCallDoc({
        callId: uniqueId("CALL_PAG"),
        customerId,
        phoneNumber: uniquePhone(),
        startedAt: new Date(now + i * 1000),
      }).save();
    }

    const req = { query: { limit: 10, page: 1 } };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.calls.length, 10, "first page must have 10 calls");
    assert.strictEqual(res.body.pagination.page, 1);
    assert.strictEqual(res.body.pagination.limit, 10);
    assert.strictEqual(res.body.pagination.total, 25);
    assert.strictEqual(res.body.pagination.totalPages, 3);
  });

  test("returns second page correctly", async () => {
    const customerId = uniqueId("CUS_PAG2");
    const now = Date.now();

    for (let i = 0; i < 25; i++) {
      await makeCallDoc({
        callId: uniqueId("CALL_PAG2"),
        customerId,
        phoneNumber: uniquePhone(),
        startedAt: new Date(now + i * 1000),
      }).save();
    }

    const req = { query: { limit: 10, page: 2 } };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.calls.length, 10, "second page must have 10 calls");
    assert.strictEqual(res.body.pagination.page, 2);
    assert.strictEqual(res.body.pagination.total, 25);
    assert.strictEqual(res.body.pagination.totalPages, 3);
  });

  test("returns third page with remaining 5 calls", async () => {
    const customerId = uniqueId("CUS_PAG3");
    const now = Date.now();

    for (let i = 0; i < 25; i++) {
      await makeCallDoc({
        callId: uniqueId("CALL_PAG3"),
        customerId,
        phoneNumber: uniquePhone(),
        startedAt: new Date(now + i * 1000),
      }).save();
    }

    const req = { query: { limit: 10, page: 3 } };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.calls.length, 5, "third page must have 5 calls");
    assert.strictEqual(res.body.pagination.page, 3);
    assert.strictEqual(res.body.pagination.total, 25);
    assert.strictEqual(res.body.pagination.totalPages, 3);
  });

  test("defaults to limit 50 and page 1 when not specified", async () => {
    const customerId = uniqueId("CUS_PAG4");
    const now = Date.now();

    for (let i = 0; i < 10; i++) {
      await makeCallDoc({
        callId: uniqueId("CALL_PAG4"),
        customerId,
        phoneNumber: uniquePhone(),
        startedAt: new Date(now + i * 1000),
      }).save();
    }

    const req = { query: {} };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.calls.length, 10);
    assert.strictEqual(res.body.pagination.page, 1);
    assert.strictEqual(res.body.pagination.limit, 50);
    assert.strictEqual(res.body.pagination.total, 10);
    assert.strictEqual(res.body.pagination.totalPages, 1);
  });

  test("returns empty array with zero total on empty database", async () => {
    const req = { query: { limit: 10, page: 1 } };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.calls.length, 0);
    assert.strictEqual(res.body.pagination.total, 0);
    assert.strictEqual(res.body.pagination.totalPages, 0);
  });

  test("returns calls sorted newest first", async () => {
    const customerId = uniqueId("CUS_PAG5");
    const now = Date.now();

    // Create calls with staggered timestamps.
    for (let i = 0; i < 5; i++) {
      await makeCallDoc({
        callId: uniqueId("CALL_PAG5"),
        customerId,
        phoneNumber: uniquePhone(),
        startedAt: new Date(now + i * 1000),
      }).save();
    }

    const req = { query: { limit: 5, page: 1 } };
    const res = makeMockRes();

    await getCalls(req, res);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.calls.length, 5);
    // First call should have the latest timestamp.
    const firstTime = new Date(res.body.calls[0].startedAt).getTime();
    const lastTime = new Date(res.body.calls[4].startedAt).getTime();
    assert.ok(firstTime >= lastTime, "calls must be sorted newest first");
  });
});
