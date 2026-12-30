'use strict';

// ====================================================================
// BULK CAMPAIGN CRASH / RESTART RECOVERY TESTS
// Simulates server crashes at various points in the bulk call flow
// and verifies safe recovery without duplicate Exotel calls or
// lost recipient outcomes.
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
const { processBulkCall } = require("../services/call/bulkCallProcessor");

function makeBulkCallDoc({
  bulkId,
  phoneNumbers,
  status = "created",
}) {
  return new BulkCall({
    bulkId,
    name: "Crash Recovery Test Campaign",
    phoneNumbers: phoneNumbers.map((pn) => {
      if (typeof pn === "string") {
        return {
          original: pn,
          normalized: pn,
          status: "pending",
        };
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
      callTimeoutMs: 60000,
      gapBetweenCallsMs: 0,
    },
  });
}

async function createCustomers(phones) {
  for (const phone of phones) {
    await Customer.create({
      customerId: uniqueId("CUS_CRASH"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
    });
  }
}

describe("Bulk Campaign Crash / Restart Recovery", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  // ================================================================
  // Scenario 1: Crash after Exotel accepts call, before finalization
  // Call record exists with terminal status; number status is "calling"
  // ================================================================

  test("Crash after Exotel accepts call — recovers from Call record, no duplicate Exotel call", async () => {
    const bulkId = uniqueId("BULK_CRASH_1");
    const phone = uniquePhone();

    await createCustomers([phone]);

    // Simulate crash state: Call record exists with terminal status,
    // but BulkCall number status is still "calling" (not finalized).
    const callId = `CALL_CRASH_${uniqueId("CRASH")}`;
    const externalCallSid = `EXOTEL_PRE_CRASH_${exotelCallCount + 1}`;
    await Call.create({
      callId,
      customerId: uniqueId("CUS_CRASH_1"),
      phoneNumber: phone,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
      externalCallSid,
    });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{
        original: phone,
        normalized: phone,
        status: "calling", // Not "pending" - would be skipped without recovery
        callId,
        externalCallSid,
        startedAt: new Date(),
      }],
    }).save();

    const bulkPromise = processBulkCall(bulkId);

    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 1, "Recovered call is counted as processed");
    assert.strictEqual(bulk.answeredCount, 1, "Recovered completed call counts as answered");
    assert.strictEqual(bulk.failedCount, 0);
    assert.strictEqual(bulk.noAnswerCount, 0);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    // CRITICAL: Exotel was NOT called again - recovery used existing Call record
    assert.strictEqual(
      exotelCallCount,
      0,
      "No duplicate Exotel call after crash recovery",
    );

    const number = bulk.phoneNumbers[0];
    assert.strictEqual(number.status, "completed");
    assert.strictEqual(number.callId, callId);
    assert.strictEqual(number.externalCallSid, externalCallSid);
    assert.strictEqual(number.persistenceError, false);
  });

  // ================================================================
  // Scenario 2: Crash after call completion but before counter update
  // Call record has terminal status; number status is "calling"
  // ================================================================

  test("Crash after call completion before counter update — recovers outcome", async () => {
    const bulkId = uniqueId("BULK_CRASH_2");
    const phone = uniquePhone();

    await createCustomers([phone]);

    const callId = `CALL_CRASH_${uniqueId("CRASH")}`;
    await Call.create({
      callId,
      customerId: uniqueId("CUS_CRASH_2"),
      phoneNumber: phone,
      direction: "outbound",
      source: "bulk",
      status: "no_answer",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 0,
      summaryStatus: "completed",
    });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{
        original: phone,
        normalized: phone,
        status: "calling",
        callId,
        startedAt: new Date(),
      }],
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 1);
    assert.strictEqual(bulk.noAnswerCount, 1, "Recovered no_answer counts correctly");
    assert.strictEqual(bulk.answeredCount, 0);
    assert.strictEqual(bulk.failedCount, 0);
    assert.strictEqual(exotelCallCount, 0, "No duplicate Exotel call");
  });

  // ================================================================
  // Scenario 3: Crash during finalization — Call record lost
  // Number status is "calling" with callId, but Call record deleted
  // ================================================================

  test("Crash during finalization — Call record lost, marked for reconciliation", async () => {
    const bulkId = uniqueId("BULK_CRASH_3");
    const phone = uniquePhone();

    await createCustomers([phone]);

    const callId = `CALL_CRASH_${uniqueId("CRASH")}`;
    const externalCallSid = `EXOTEL_PRE_CRASH_${exotelCallCount + 1}`;
    // Call record does NOT exist (lost during crash)
    // But BulkCall number has callId and externalCallSid

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{
        original: phone,
        normalized: phone,
        status: "calling",
        callId,
        externalCallSid,
        startedAt: new Date(),
      }],
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 1, "Recovered recipient is counted as processed");
    assert.strictEqual(
      bulk.persistenceFailedCount,
      1,
      "Persistence failure tracked separately",
    );
    assert.strictEqual(bulk.failedCount, 0, "Not counted as telephony failure");
    assert.strictEqual(bulk.answeredCount, 0);
    assert.strictEqual(bulk.noAnswerCount, 0);
    assert.strictEqual(exotelCallCount, 0, "No duplicate Exotel call");

    const number = bulk.phoneNumbers[0];
    assert.strictEqual(number.status, "failed");
    assert.strictEqual(number.persistenceError, true, "Marked for reconciliation");
    assert.ok(number.error, "Error message recorded");
    assert.strictEqual(number.callId, callId, "Call ID preserved for reconciliation");
    assert.strictEqual(number.externalCallSid, externalCallSid, "Exotel SID preserved");
  });

  // ================================================================
  // Scenario 4: Duplicate Exotel webhook after restart
  // ================================================================

  test("Duplicate Exotel webhook after restart — no double processing", async () => {
    const bulkId = uniqueId("BULK_CRASH_4");
    const phone = uniquePhone();

    await createCustomers([phone]);

    const callId = `CALL_CRASH_${uniqueId("CRASH")}`;
    await Call.create({
      callId,
      customerId: uniqueId("CUS_CRASH_4"),
      phoneNumber: phone,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
    });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{
        original: phone,
        normalized: phone,
        status: "calling",
        callId,
        startedAt: new Date(),
      }],
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 1);
    assert.strictEqual(bulk.answeredCount, 1);
    assert.strictEqual(exotelCallCount, 0, "Exotel not called at all during recovery");
  });

  // ================================================================
  // Scenario 5: Duplicate Exotel webhook after restart (multiple recipients)
  // ================================================================

  test("Multiple recovered calls — no duplicate Exotel calls across all recipients", async () => {
    const bulkId = uniqueId("BULK_CRASH_5");
    const phone1 = uniquePhone();
    const phone2 = uniquePhone();
    const phone3 = uniquePhone();

    await createCustomers([phone1, phone2, phone3]);

    // All three recipients crashed with completed Call records
    const callId1 = `CALL_CRASH_${uniqueId("CRASH")}`;
    const callId2 = `CALL_CRASH_${uniqueId("CRASH")}`;
    const callId3 = `CALL_CRASH_${uniqueId("CRASH")}`;

    await Call.create({
      callId: callId1,
      customerId: uniqueId("CUS_CRASH_5_1"),
      phoneNumber: phone1,
      direction: "outbound",
      source: "bulk",
      status: "completed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
    });
    await Call.create({
      callId: callId2,
      customerId: uniqueId("CUS_CRASH_5_2"),
      phoneNumber: phone2,
      direction: "outbound",
      source: "bulk",
      status: "no_answer",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 0,
      summaryStatus: "completed",
    });
    await Call.create({
      callId: callId3,
      customerId: uniqueId("CUS_CRASH_5_3"),
      phoneNumber: phone3,
      direction: "outbound",
      source: "bulk",
      status: "failed",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 0,
      summaryStatus: "completed",
    });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [
        {
          original: phone1,
          normalized: phone1,
          status: "calling",
          callId: callId1,
          startedAt: new Date(),
        },
        {
          original: phone2,
          normalized: phone2,
          status: "calling",
          callId: callId2,
          startedAt: new Date(),
        },
        {
          original: phone3,
          normalized: phone3,
          status: "calling",
          callId: callId3,
          startedAt: new Date(),
        },
      ],
    }).save();

    const bulkPromise = processBulkCall(bulkId);
    await bulkPromise;

    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 3, "All 3 recovered recipients processed");
    assert.strictEqual(bulk.answeredCount, 1, "One completed call");
    assert.strictEqual(bulk.noAnswerCount, 1, "One no_answer call");
    assert.strictEqual(bulk.failedCount, 1, "One failed call");
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0, "No duplicate Exotel calls across all recipients");
  });
});
