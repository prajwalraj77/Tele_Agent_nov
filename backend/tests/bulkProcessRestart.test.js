'use strict';

// ====================================================================
// PROCESS RESTART RECOVERY TEST
//
// Verifies that after a Node.js process restart (simulated by clearing
// the in-memory activeBulkProcessors map), processBulkCall can:
//
//   1. Recover recipients whose Call records have terminal status
//      without calling Exotel again
//   2. Complete the campaign with correct counters
//   3. Never dial the same customer twice
//
// This tests the genuine recovery code path at bulkCallProcessor.js
// lines 1348-1528. The in-memory activeBulkProcessors map is lost on
// process restart, so clearing it simulates the restart boundary.
// ====================================================================

const exotelCallService =
  require("../transports/exotel/exotelCallService");

let exotelCallCount = 0;
const mockInitiateExotelFlowCall = async (params) => {
  exotelCallCount += 1;
  return {
    callSid: `EXOTEL_RESTART_${exotelCallCount}`,
    phoneNumber: params.phoneNumber,
  };
};
exotelCallService.initiateExotelFlowCall = mockInitiateExotelFlowCall;

const { test, describe, before, after, beforeEach, afterEach } = require("node:test");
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
const { processBulkCall, clearActiveProcessors } = require("../services/call/bulkCallProcessor");

function makeBulkCallDoc({ bulkId, phoneNumbers, status = "created" }) {
  return new BulkCall({
    bulkId,
    name: "Restart Recovery Test Campaign",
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
      callTimeoutMs: 60000,
      gapBetweenCallsMs: 0,
    },
  });
}

async function createCustomers(phones) {
  for (const phone of phones) {
    await Customer.create({
      customerId: uniqueId("CUS_RESTART"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
    });
  }
}

async function createCallRecord(callId, phone, status = "completed", externalCallSid = null) {
  await Call.create({
    callId,
    customerId: uniqueId("CUS_CALL_RESTART"),
    phoneNumber: phone,
    direction: "outbound",
    source: "bulk",
    status,
    startedAt: new Date(),
    endedAt: new Date(),
    durationSeconds: 30,
    summaryStatus: "completed",
    externalCallSid: externalCallSid || `EXOTEL_PRE_${callId}`,
  });
}

// Simulate process restart: clear the in-memory activeBulkProcessors map
function simulateProcessRestart() {
  clearActiveProcessors();
}

describe("Bulk Campaign Process Restart Recovery", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(() => {
    exotelCallCount = 0;
  });

  afterEach(async () => {
    clearActiveProcessors();
  });

  // ================================================================
  // Scenario 1: All recipients recovered from Call records
  // No Exotel calls, no duplicate dialing
  // ================================================================

  test("All recipients recovered from Call records — zero Exotel calls after restart", async () => {
    const bulkId = uniqueId("BULK_RESTART_ALL");
    const phone1 = uniquePhone();
    const phone2 = uniquePhone();
    const phone3 = uniquePhone();

    await createCustomers([phone1, phone2, phone3]);

    // All three recipients crashed with completed Call records
    const callId1 = `CALL_RESTART_${uniqueId("REC")}`;
    const callId2 = `CALL_RESTART_${uniqueId("REC")}`;
    const callId3 = `CALL_RESTART_${uniqueId("REC")}`;

    await createCallRecord(callId1, phone1, "completed", `EXOTEL_PRE_${callId1}`);
    await createCallRecord(callId2, phone2, "no_answer", `EXOTEL_PRE_${callId2}`);
    await createCallRecord(callId3, phone3, "failed", `EXOTEL_PRE_${callId3}`);

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [
        {
          original: phone1,
          normalized: phone1,
          status: "calling",
          callId: callId1,
          externalCallSid: `EXOTEL_PRE_${callId1}`,
          startedAt: new Date(),
        },
        {
          original: phone2,
          normalized: phone2,
          status: "calling",
          callId: callId2,
          externalCallSid: `EXOTEL_PRE_${callId2}`,
          startedAt: new Date(),
        },
        {
          original: phone3,
          normalized: phone3,
          status: "calling",
          callId: callId3,
          externalCallSid: `EXOTEL_PRE_${callId3}`,
          startedAt: new Date(),
        },
      ],
    }).save();

    // ========== PROCESS 1 (before crash) ==========
    await processBulkCall(bulkId);

    let bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 3);
    assert.strictEqual(bulk.answeredCount, 1);
    assert.strictEqual(bulk.noAnswerCount, 1);
    assert.strictEqual(bulk.failedCount, 1);
    assert.strictEqual(bulk.persistenceFailedCount, 0);
    assert.strictEqual(exotelCallCount, 0, "No Exotel calls during process 1");

    // ========== SIMULATE PROCESS RESTART ==========
    simulateProcessRestart();

    // ========== PROCESS 2 (after restart) ==========
    // processBulkCall should find nothing to do (all recipients processed)
    await processBulkCall(bulkId);

    const bulkAfter = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulkAfter.status, "completed");
    assert.strictEqual(bulkAfter.processedCount, 3);
    assert.strictEqual(
      exotelCallCount,
      0,
      "No duplicate Exotel calls after restart"
    );

    // Verify no recipient was re-dialed
    for (const num of bulkAfter.phoneNumbers) {
      assert.strictEqual(
        num.persistenceError,
        false,
        `Recipient ${num.original} should not have persistenceError`
      );
    }
  });

  // ================================================================
  // Scenario 2: Lost Call record — marked for reconciliation
  // ================================================================

  test("Lost Call record — marked for reconciliation, no Exotel call", async () => {
    const bulkId = uniqueId("BULK_RESTART_LOST");
    const phone = uniquePhone();

    await createCustomers([phone]);

    // Call record does NOT exist (lost during crash)
    // But BulkCall number has callId and externalCallSid
    const callId = `CALL_RESTART_LOST_${uniqueId("REC")}`;

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [
        { original: phone, normalized: phone, status: "calling", callId, externalCallSid: "EXOTEL_PRE_LOST", startedAt: new Date() },
      ],
    }).save();

    // Simulate process restart
    simulateProcessRestart();

    await processBulkCall(bulkId);

    const totalCalls = exotelCallCount;
    const bulk = await BulkCall.findOne({ bulkId }).lean();

    assert.strictEqual(bulk.status, "completed");
    assert.strictEqual(bulk.processedCount, 1, "Recipient processed despite lost Call record");
    assert.strictEqual(
      bulk.persistenceFailedCount,
      1,
      "Persistence failure tracked separately"
    );
    assert.strictEqual(totalCalls, 0, "No Exotel call for lost Call record");

    const number = bulk.phoneNumbers[0];
    assert.strictEqual(number.persistenceError, true, "Marked for reconciliation");
    assert.ok(number.error, "Error message recorded");
    assert.strictEqual(number.callId, callId, "Call ID preserved for reconciliation");
    assert.strictEqual(
      number.externalCallSid,
      "EXOTEL_PRE_LOST",
      "Exotel SID preserved for reconciliation"
    );
  });
});
