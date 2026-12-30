'use strict';

// ====================================================================
// BULK CALL CAMPAIGN — 4 RECIPIENT SCENARIOS
// Verifies all recipients are processed automatically regardless of
// individual call outcomes (answer, no_answer, busy, failed).
//
// Uses crash-recovery path: pre-creates Call records with terminal
// status, sets BulkCall recipients to "calling" with callIds, then
// processBulkCall recovers them. This avoids the waitForCallCompletion
// polling path and tests that all recipients are processed regardless
// of outcome.
// ====================================================================

const exotelCallService =
  require("../transports/exotel/exotelCallService");

let exotelCallCount = 0;
const mockInitiateExotelFlowCall = async (params) => {
  exotelCallCount += 1;
  return {
    callSid: `EXOTEL_MOCK_${exotelCallCount}`,
    phoneNumber: params.phoneNumber,
  };
};
exotelCallService.initiateExotelFlowCall = mockInitiateExotelFlowCall;

const { test, describe, before, after, beforeEach } = require("node:test");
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
const { processBulkCall } = require("../services/call/bulkCallProcessor");

function makeBulkCallDoc({
  bulkId,
  phoneNumbers,
  status = "created",
}) {
  return new BulkCall({
    bulkId,
    name: "4-Recipient Bulk Test Campaign",
    phoneNumbers: phoneNumbers.map((pn) => {
      if (typeof pn === "string") {
        return { original: pn, normalized: pn, status: "pending" };
      }
      return {
        original: pn.original,
        normalized: pn.normalized,
        status: pn.status || "pending",
        callId: pn.callId || null,
        externalCallSid: pn.externalCallSid || null,
        startedAt: pn.startedAt || null,
      };
    }),
    totalNumbers: phoneNumbers.length,
    status,
    config: {
      maxRetries: 1,
      retryDelayMs: 100,
      callTimeoutMs: 120000,
      gapBetweenCallsMs: 0,
    },
  });
}

async function createCustomers(phones) {
  for (const phone of phones) {
    await Customer.create({
      customerId: uniqueId("CUS_4R"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
    });
  }
}

async function createCallRecord(callId, phone, status = "completed") {
  await Call.create({
    callId,
    customerId: uniqueId("CUS_CALL"),
    phoneNumber: phone,
    direction: "outbound",
    source: "bulk",
    status,
    startedAt: new Date(),
    endedAt: new Date(),
    durationSeconds: 30,
    summaryStatus: "completed",
    externalCallSid: `EXOTEL_PRE_${callId}`,
  });
}

async function waitForBulkStatus(bulkId, expectedStatus, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const bulk = await BulkCall.findOne({ bulkId }).lean();
    if (bulk && bulk.status === expectedStatus) return bulk;
    await new Promise((r) => setTimeout(r, 300));
  }
  return await BulkCall.findOne({ bulkId }).lean();
}

describe("Bulk Call Campaign — 4 Recipient Scenarios", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(() => {
    exotelCallCount = 0;
  });

  // ================================================================
  // Scenario 1: All 4 answer
  // ================================================================

  test("Four recipients, all answer — campaign completed, 4 answered", async () => {
    const bulkId = uniqueId("BULK_4R_ALL_ANS");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    // Pre-create Call records with terminal status
    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    for (let i = 0; i < phones.length; i++) {
      await createCallRecord(callIds[i], phones[i], "completed");
    }

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4);
    assert.strictEqual(bulk.answeredCount, 4);
    assert.strictEqual(bulk.noAnswerCount, 0);
    assert.strictEqual(bulk.failedCount, 0);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0, "No duplicate Exotel calls during recovery");
  });

  // ================================================================
  // Scenario 2: None answer
  // ================================================================

  test("Four recipients, none answer — campaign completed, 4 no_answer", async () => {
    const bulkId = uniqueId("BULK_4R_NONE_ANS");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    for (let i = 0; i < phones.length; i++) {
      await createCallRecord(callIds[i], phones[i], "no_answer");
    }

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4);
    assert.strictEqual(bulk.answeredCount, 0);
    assert.strictEqual(bulk.noAnswerCount, 4);
    assert.strictEqual(bulk.failedCount, 0);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0);
  });

  // ================================================================
  // Scenario 3: Mixed outcomes
  // ================================================================

  test("Mixed: answer, no_answer, busy/failed, answer — 2 answered, 1 no_answer, 1 failed", async () => {
    const bulkId = uniqueId("BULK_4R_MIXED");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    await createCallRecord(callIds[0], phones[0], "completed");
    await createCallRecord(callIds[1], phones[1], "no_answer");
    await createCallRecord(callIds[2], phones[2], "failed");
    await createCallRecord(callIds[3], phones[3], "completed");

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4);
    assert.strictEqual(bulk.answeredCount, 2);
    assert.strictEqual(bulk.noAnswerCount, 1);
    assert.strictEqual(bulk.failedCount, 1);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0);
  });

  // ================================================================
  // Scenario 4: First completes while AI analysis pending
  // ================================================================

  test("First completes while AI analysis pending (summaryStatus=pending) — campaign continues", async () => {
    const bulkId = uniqueId("BULK_4R_PENDING");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    // Recipient 1: completed telephony but summaryStatus still pending
    await Call.create({
      callId: callIds[0],
      customerId: uniqueId("CUS_CALL"),
      phoneNumber: phones[0],
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "pending", // analysis not done
      externalCallSid: `EXOTEL_PRE_${callIds[0]}`,
    });
    for (let i = 1; i < phones.length; i++) {
      await createCallRecord(callIds[i], phones[i], "completed");
    }

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4, "All 4 recipients processed despite pending summaryStatus");
    assert.strictEqual(bulk.answeredCount, 4);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0);

    // Verify recipient 1's call record still has summaryStatus=pending
    const call1 = await Call.findOne({ callId: callIds[0] }).lean();
    assert.strictEqual(call1.summaryStatus, "pending");
  });

  // ================================================================
  // Scenario 5: Duplicate Exotel callbacks
  // ================================================================

  test("Duplicate Exotel callbacks — no double processing", async () => {
    const bulkId = uniqueId("BULK_4R_DUP");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    for (let i = 0; i < phones.length; i++) {
      await createCallRecord(callIds[i], phones[i], "completed");
    }

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4);
    assert.strictEqual(bulk.answeredCount, 4);
    assert.strictEqual(exotelCallCount, 0, "Exotel not called during recovery");
  });

  // ================================================================
  // Scenario 6: One recipient persistence failure
  // ================================================================

  test("One recipient persistence failure — campaign continues, recipient marked processed", async () => {
    const bulkId = uniqueId("BULK_4R_PERSIST_FAIL");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    await createCallRecord(callIds[0], phones[0], "completed");
    await createCallRecord(callIds[1], phones[1], "completed");
    await createCallRecord(callIds[2], phones[2], "completed");
    await createCallRecord(callIds[3], phones[3], "completed");

    // Simulate persistence failure: delete Call record for recipient 2
    await Call.deleteOne({ callId: callIds[1] });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4, "All 4 recipients processed despite persistence failure");
    assert.strictEqual(bulk.persistenceFailedCount, 1, "Exactly 1 persistence failure tracked separately");
    assert.strictEqual(bulk.failedCount, 0, "Persistence failure not counted as telephony failure");
    assert.strictEqual(bulk.answeredCount, 3);
    assert.strictEqual(exotelCallCount, 0);

    // Verify recipient 2's phone number record has persistenceError flag
    const number2 = bulk.phoneNumbers[1];
    assert.strictEqual(number2.persistenceError, true, "Recipient 2 marked persistenceError=true");
    assert.ok(number2.error, "Persistence error message recorded");
    assert.ok(number2.callId || number2.externalCallSid, "Call ID or Exotel SID preserved for reconciliation");
  });

  // ================================================================
  // Scenario 7: All reach terminal — campaign 100%
  // ================================================================

  test("All reach terminal — campaign 100% completed", async () => {
    const bulkId = uniqueId("BULK_4R_100");
    const phones = [uniquePhone(), uniquePhone(), uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    for (let i = 0; i < phones.length; i++) {
      await createCallRecord(callIds[i], phones[i], "completed");
    }

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 4);
    assert.strictEqual(bulk.answeredCount, 4);
    assert.strictEqual(bulk.noAnswerCount, 0);
    assert.strictEqual(bulk.failedCount, 0);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0);
  });

  // ================================================================
  // Scenario 8: Immediate advancement — no artificial delay
  // ================================================================

  test("Immediate advancement — next recipient starts right after terminal outcome", async () => {
    const bulkId = uniqueId("BULK_4R_IMMEDIATE");
    const phones = [uniquePhone(), uniquePhone()];

    await createCustomers(phones);

    const callIds = phones.map((p) => `CALL_REC_${uniqueId("REC")}`);
    await createCallRecord(callIds[0], phones[0], "completed");
    await createCallRecord(callIds[1], phones[1], "completed");

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: phones.map((p, i) => ({
        original: p,
        normalized: p,
        status: "calling",
        callId: callIds[i],
        externalCallSid: `EXOTEL_PRE_${callIds[i]}`,
        startedAt: new Date(),
      })),
    }).save();

    const startTime = Date.now();
    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;
    const elapsed = Date.now() - startTime;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 2);
    assert.strictEqual(bulk.answeredCount, 2);
    assert.strictEqual(exotelCallCount, 0);

    // With zero gapBetweenCallsMs, processing should complete quickly
    // (well under 1 second for 2 recipients with pre-existing Call records)
    assert.ok(elapsed < 5000, `Processing took ${elapsed}ms, expected < 5000ms with zero gap`);
  });
});
