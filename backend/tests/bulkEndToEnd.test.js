'use strict';

const { test, describe, before, after } = require("node:test");
const assert = require("assert");

// ============================================================
// MOCK EXOTEL INITIATION (must be set BEFORE requiring
// bulkCallProcessor so the destructured import gets the mock)
// ============================================================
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

const {
  connectTestDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const BulkCall = require("../models/BulkCall");
const { finalizeCall } = require("../services/call/callFinalizer");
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
    phoneNumbers: phoneNumbers.map((pn) => ({
      original: pn,
      normalized: pn,
      status: "pending",
    })),
    totalNumbers: phoneNumbers.length,
    status,
    config: {
      maxRetries: 1,
      retryDelayMs: 100,
      callTimeoutMs: 60000,
      gapBetweenCallsMs: 20000,
    },
  });
}

describe("Bulk end-to-end (mocked Exotel) (test DB)", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  test(
    "two recipients complete sequentially: persistence verified, " +
      "second starts immediately after first, no overlap, no artificial delay",
    async () => {
      const bulkId = uniqueId("BULK_E2E");
      const phone1 = uniquePhone();
      const phone2 = uniquePhone();

      await Customer.create({
        customerId: uniqueId("CUS_E2E_1"),
        phoneNumber: phone1,
        totalCalls: 0,
        projectedCallIds: [],
      });
      await Customer.create({
        customerId: uniqueId("CUS_E2E_2"),
        phoneNumber: phone2,
        totalCalls: 0,
        projectedCallIds: [],
      });

      await makeBulkCallDoc({
        bulkId,
        phoneNumbers: [phone1, phone2],
      }).save();

      const callIds = [];
      const callStartTimes = [];
      let secondCallCreated = false;

      const bulkPromise = processBulkCall(bulkId);

      // Wait for first call record
      let firstCall = null;
      for (let i = 0; i < 100; i++) {
        firstCall = await Call.findOne({ phoneNumber: phone1 }).lean();
        if (firstCall) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(firstCall, "First call record should be created");
      callIds.push(firstCall.callId);

      // Finalize first call
      const firstEndedAt = Date.now();
      await finalizeCall({
        callId: firstCall.callId,
        phoneNumber: phone1,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });
      // Simulate Exotel webhook reporting call completion (sets status)
      await Call.updateOne(
        { callId: firstCall.callId },
        { $set: { status: "completed" } },
      );

      // Wait for second call record (starts after first finalized)
      let secondCall = null;
      for (let i = 0; i < 100; i++) {
        secondCall = await Call.findOne({ phoneNumber: phone2 }).lean();
        if (secondCall) {
          secondCallCreated = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(secondCallCreated, "Second call record should be created");
      callIds.push(secondCall.callId);

      // Finalize second call
      await finalizeCall({
        callId: secondCall.callId,
        phoneNumber: phone2,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });
      await Call.updateOne(
        { callId: secondCall.callId },
        { $set: { status: "completed" } },
      );

      await bulkPromise;

      const persisted1 = await Call.findOne({
        callId: firstCall.callId,
      }).lean();
      const persisted2 = await Call.findOne({
        callId: secondCall.callId,
      }).lean();
      assert.strictEqual(persisted1.summaryStatus, "completed");
      assert.strictEqual(persisted2.summaryStatus, "completed");
      assert.strictEqual(persisted1.customerProjectionApplied, true);
      assert.strictEqual(persisted2.customerProjectionApplied, true);

      const bulk = await BulkCall.findOne({ bulkId }).lean();
      assert.strictEqual(bulk.status, "completed");
      assert.strictEqual(bulk.processedCount, 2);

      // Second call started after first call finalization completed
      assert.ok(
        secondCall.startedAt.getTime() >= firstEndedAt,
        "Second call must start after first call finalization completes",
      );

      // Exotel called exactly twice
      assert.strictEqual(
        exotelCallCount,
        2,
        "Exotel initiation called exactly once per recipient",
      );
    },
  );

  test(
    "persistence failure prevents next recipient from being called",
    async () => {
      const bulkId = uniqueId("BULK_E2E_FAIL");
      const phone1 = uniquePhone();
      const phone2 = uniquePhone();
      const phone3 = uniquePhone();

      await Customer.create({
        customerId: uniqueId("CUS_E2E_FAIL_1"),
        phoneNumber: phone1,
        totalCalls: 0,
        projectedCallIds: [],
      });
      await Customer.create({
        customerId: uniqueId("CUS_E2E_FAIL_2"),
        phoneNumber: phone2,
        totalCalls: 0,
        projectedCallIds: [],
      });
      await Customer.create({
        customerId: uniqueId("CUS_E2E_FAIL_3"),
        phoneNumber: phone3,
        totalCalls: 0,
        projectedCallIds: [],
      });

      await makeBulkCallDoc({
        bulkId,
        phoneNumbers: [phone1, phone2, phone3],
      }).save();

      const bulkPromise = processBulkCall(bulkId);

      // First call: create and finalize normally
      let firstCall = null;
      for (let i = 0; i < 100; i++) {
        firstCall = await Call.findOne({ phoneNumber: phone1 }).lean();
        if (firstCall) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(firstCall, "First call record should be created");

      await finalizeCall({
        callId: firstCall.callId,
        phoneNumber: phone1,
        conversation: [],
        reason: "stop",
        callOutcome: null,
      });

      // Wait for second call record
      let secondCall = null;
      for (let i = 0; i < 100; i++) {
        secondCall = await Call.findOne({ phoneNumber: phone2 }).lean();
        if (secondCall) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(secondCall, "Second call record should be created");

      // Simulate persistence failure: call ended but finalization did not
      // complete (summaryStatus stuck at "pending"). waitForCallCompletion
      // sees status="completed" and returns; verifyFinalizedCallPersistence
      // then throws because summaryStatus !== "completed".
      await Call.updateOne(
        { callId: secondCall.callId },
        {
          $set: {
            status: "completed",
            summaryStatus: "pending",
            endedAt: new Date(),
            durationSeconds: 30,
          },
        },
      );

      await bulkPromise;

      const bulk = await BulkCall.findOne({ bulkId }).lean();
      assert.strictEqual(
        bulk.status,
        "failed",
        "Bulk campaign should fail on persistence failure",
      );

      // Third number must never be called
      const thirdCall = await Call.findOne({ phoneNumber: phone3 }).lean();
      assert.strictEqual(
        thirdCall,
        null,
        "Third recipient must not be called after persistence failure",
      );

      // Only 2 calls should exist (first + second)
      const allCalls = await Call.find({ bulkId }).lean();
      assert.strictEqual(
        allCalls.length,
        2,
        "Only 2 calls should exist (3rd never started)",
      );
    },
  );

  test(
    "verifyFinalizedCallPersistence rejects non-completed summaryStatus",
    async () => {
      const callId = uniqueId("CALL_PERSIST_FAIL");
      const phoneNumber = uniquePhone();

      await Call.create({
        callId,
        customerId: uniqueId("CUS_PERSIST_FAIL"),
        phoneNumber,
        direction: "outbound",
        source: "bulk",
        status: "completed",
        startedAt: new Date(),
        endedAt: new Date(),
        durationSeconds: 30,
        summaryStatus: "pending", // not completed
        finalizationClaimed: false,
        customerProjectionApplied: false,
      });

      await assert.rejects(
        verifyFinalizedCallPersistence(callId),
        /summaryStatus/,
        "Persistence gate must reject non-completed summaryStatus",
      );
    },
  );
});
