'use strict';

// ====================================================================
// BULK END-TO-END TESTS (mocked Exotel)
// Verifies bulk campaign processing with recovery path (no processSingleCall).
// All tests use pre-created Call records with terminal status, exercising
// the crash recovery code path in bulkCallProcessor.js lines 1348-1528.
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
const { verifyFinalizedCallPersistence } =
  require("../services/call/bulkCallProcessor");

function makeBulkCallDoc({
  bulkId,
  phoneNumbers,
  status = "created",
}) {
  return new BulkCall({
    bulkId,
    name: "E2E Bulk Test Campaign",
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
      customerId: uniqueId("CUS_E2E"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
    });
  }
}

async function createCallRecord(callId, phone, status = "completed", externalCallSid = null) {
  await Call.create({
    callId,
    customerId: uniqueId("CUS_CALL_E2E"),
    phoneNumber: phone,
    direction: "outbound",
    source: "bulk",
    status,
    startedAt: new Date(),
    endedAt: new Date(),
    durationSeconds: 30,
    summaryStatus: "completed",
    externalCallSid: externalCallSid || `EXOTEL_PRE_${callId}`,
    customerProjectionApplied: true,
    finalizationClaimed: true,
  });
}

describe("Bulk end-to-end (mocked Exotel) (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  // ================================================================
  // Test 1: Two recipients complete sequentially
  // ================================================================

  test(
    "two recipients complete sequentially: persistence verified, " +
      "second starts immediately after first, no overlap, no artificial delay",
    async () => {
      const bulkId = uniqueId("BULK_E2E");
      const phone1 = uniquePhone();
      const phone2 = uniquePhone();

      await createCustomers([phone1, phone2]);

      const callId1 = `CALL_E2E_${uniqueId("E2E")}`;
      const callId2 = `CALL_E2E_${uniqueId("E2E")}`;
      await createCallRecord(callId1, phone1, "completed", `EXOTEL_PRE_${callId1}`);
      await createCallRecord(callId2, phone2, "completed", `EXOTEL_PRE_${callId2}`);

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
        ],
      }).save();

      const startTime = Date.now();
      await processBulkCall(bulkId);
      const elapsed = Date.now() - startTime;

      const persisted1 = await Call.findOne({ callId: callId1 }).lean();
      const persisted2 = await Call.findOne({ callId: callId2 }).lean();
      assert.strictEqual(persisted1.summaryStatus, "completed");
      assert.strictEqual(persisted2.summaryStatus, "completed");
      assert.strictEqual(persisted1.customerProjectionApplied, true);
      assert.strictEqual(persisted2.customerProjectionApplied, true);

      const bulk = await BulkCall.findOne({ bulkId }).lean();
      assert.strictEqual(bulk.status, "completed");
      assert.strictEqual(bulk.processedCount, 2);
      assert.strictEqual(bulk.answeredCount, 2);
      assert.strictEqual(bulk.failedCount, 0);
      assert.strictEqual(bulk.noAnswerCount, 0);
      assert.strictEqual(exotelCallCount, 0, "No Exotel calls during recovery");

      assert.ok(
        elapsed < 5000,
        `Processing took ${elapsed}ms, expected < 5000ms with zero gap`,
      );
    },
  );

  // ================================================================
  // Test 2: Persistence gate does not block next recipient
  // ================================================================

  test(
    "persistence gate no longer blocks next recipient: summaryStatus pending " +
      "does not stop the campaign",
    async () => {
      const bulkId = uniqueId("BULK_E2E_PERSIST");
      const phone1 = uniquePhone();
      const phone2 = uniquePhone();
      const phone3 = uniquePhone();

      await createCustomers([phone1, phone2, phone3]);

      const callId1 = `CALL_PERSIST_${uniqueId("E2E")}`;
      const callId2 = `CALL_PERSIST_${uniqueId("E2E")}`;
      const callId3 = `CALL_PERSIST_${uniqueId("E2E")}`;

      // Recipient 1: completed, summaryStatus=completed
      await createCallRecord(callId1, phone1, "completed", `EXOTEL_PRE_${callId1}`);

      // Recipient 2: completed, summaryStatus=pending (simulates pending analysis)
      await Call.create({
        callId: callId2,
        customerId: uniqueId("CUS_CALL_P2"),
        phoneNumber: phone2,
        direction: "outbound",
        source: "bulk",
        status: "completed",
        startedAt: new Date(),
        endedAt: new Date(),
        durationSeconds: 30,
        summaryStatus: "pending",
        externalCallSid: `EXOTEL_PRE_${callId2}`,
        customerProjectionApplied: false,
        finalizationClaimed: false,
      });

      // Recipient 3: completed, summaryStatus=completed
      await createCallRecord(callId3, phone3, "completed", `EXOTEL_PRE_${callId3}`);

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

      const startTime = Date.now();
      await processBulkCall(bulkId);
      const elapsed = Date.now() - startTime;

      const bulk = await BulkCall.findOne({ bulkId }).lean();
      assert.strictEqual(bulk.status, "completed");
      assert.strictEqual(bulk.processedCount, 3, "All 3 recipients processed");
      assert.strictEqual(bulk.answeredCount, 3);
      assert.strictEqual(bulk.failedCount, 0);
      assert.strictEqual(bulk.noAnswerCount, 0);
      assert.strictEqual(bulk.persistenceFailedCount, 0);
      assert.strictEqual(exotelCallCount, 0, "No Exotel calls during recovery");
      assert.ok(elapsed < 5000, `Processing took ${elapsed}ms`);

      // Verify callId2 still has summaryStatus="pending" (was not changed by recovery)
      const call2 = await Call.findOne({ callId: callId2 }).lean();
      assert.strictEqual(call2.summaryStatus, "pending", "summaryStatus remains pending");

      // Verify phone2 record does NOT have persistenceError (recovery succeeded)
      const number2 = bulk.phoneNumbers[1];
      assert.strictEqual(number2.persistenceError, false, "Recipient 2 should not have persistenceError");
    },
  );

  // ================================================================
  // Test 3: verifyFinalizedCallPersistence accepts pending summaryStatus
  // ================================================================

  test(
    "verifyFinalizedCallPersistence accepts pending summaryStatus (telephony complete)",
    async () => {
      const callId = uniqueId("CALL_PERSIST_OK");
      const phoneNumber = uniquePhone();

      await Call.create({
        callId,
        customerId: uniqueId("CUS_PERSIST_OK"),
        phoneNumber,
        direction: "outbound",
        source: "bulk",
        status: "completed",
        startedAt: new Date(),
        endedAt: new Date(),
        durationSeconds: 30,
        summaryStatus: "pending",
        finalizationClaimed: false,
        customerProjectionApplied: false,
      });

      const persisted = await verifyFinalizedCallPersistence(callId);
      assert.strictEqual(persisted.callId, callId);
      assert.strictEqual(persisted.status, "completed");
    },
  );
});
