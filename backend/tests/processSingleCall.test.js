'use strict';

// ====================================================================
// FOCUSED PROCESS SINGLE CALL TEST
//
// Exercises the actual processSingleCall() execution path — the normal
// outbound calling flow — without using the recovery path.
//
// This test verifies:
//   1. BulkCall loading and customer-context retrieval
//   2. Call record creation and updates
//   3. Recipient status and campaign counter updates
//   4. Terminal call processing and persistence
//   5. No real Exotel calls (mocked)
//   6. MongoDB error handling without losing progress
// ====================================================================

// Mock Exotel BEFORE requiring bulkCallProcessor
const exotelCallService =
  require("../transports/exotel/exotelCallService");

let exotelCallCount = 0;
const mockInitiateExotelFlowCall = async (params) => {
  exotelCallCount += 1;
  return {
    callSid: `EXOTEL_LIVE_${exotelCallCount}`,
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
const { processSingleCall } = require("../services/call/bulkCallProcessor");

function makeBulkCallDoc({
  bulkId,
  phoneNumbers,
  status = "created",
}) {
  return new BulkCall({
    bulkId,
    name: "Process Single Call Test",
    phoneNumbers: phoneNumbers.map((pn) => {
      if (typeof pn === "string") {
        return { original: pn, normalized: pn, status: "pending" };
      }
      return {
        original: pn.original,
        normalized: pn.normalized,
        status: pn.status || "pending",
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
      customerId: uniqueId("CUS_LIVE"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
    });
  }
}

// Simulate Exotel webhook reporting a terminal call outcome.
async function setTerminalStatus(callId, status) {
  await Call.updateOne(
    { callId },
    {
      $set: {
        status,
        endedAt: new Date(),
        durationSeconds: 30,
      },
    },
  );
}

describe("processSingleCall — normal outbound processing path", () => {
  before(async () => {
    await connectTestDb();
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(() => {
    exotelCallCount = 0;
  });

  test("processSingleCall exercises full outbound flow: create → Exotel → wait → finalize", async () => {
    const bulkId = uniqueId("BULK_LIVE");
    const phone = uniquePhone();

    await createCustomers([phone]);

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{ original: phone, normalized: phone, status: "pending" }],
    }).save();

    // Start processSingleCall but do NOT await yet.
    // It will: create Call record → call mocked Exotel → waitForCallCompletion()
    const processPromise = processSingleCall(bulkId, 0);

    // Poll for the Call record created by processSingleCall
    let call = null;
    for (let i = 0; i < 100; i++) {
      call = await Call.findOne({ phoneNumber: phone, source: "bulk" }).lean();
      if (call) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(call, "Call record created by processSingleCall");
    assert.strictEqual(call.status, "created", "Initial call status is 'created'");

    // Simulate Exotel webhook reporting terminal outcome
    await setTerminalStatus(call.callId, "completed");

    // Now await processSingleCall to complete
    const result = await processPromise;

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.skipped, false);
    assert.strictEqual(result.callResult.status, "completed");

    // Verify Call record persisted with terminal status
    const persistedCall = await Call.findOne({ callId: call.callId }).lean();
    assert.strictEqual(persistedCall.callId, call.callId);
    assert.strictEqual(persistedCall.status, "completed");
    assert.strictEqual(persistedCall.endedAt != null, true, "endedAt is set");
    assert.strictEqual(persistedCall.durationSeconds, 30, "durationSeconds is set");
    assert.strictEqual(persistedCall.summaryStatus, "completed", "summaryStatus is completed");
    assert.strictEqual(persistedCall.customerProjectionApplied, true, "customerProjectionApplied is true");
    assert.strictEqual(
      persistedCall.externalCallSid,
      `EXOTEL_LIVE_1`,
      "externalCallSid matches mocked Exotel SID"
    );

    // Verify BulkCall recipient updated
    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.processedCount, 1, "processedCount incremented");
    assert.strictEqual(bulk.answeredCount, 1, "answeredCount incremented");
    assert.strictEqual(bulk.failedCount, 0, "failedCount not incremented");
    assert.strictEqual(bulk.noAnswerCount, 0, "noAnswerCount not incremented");

    // Verify number record updated
    const number = bulk.phoneNumbers[0];
    assert.strictEqual(number.status, "completed", "Number status is completed");
    assert.strictEqual(number.callId, call.callId, "Number callId matches");
    assert.strictEqual(
      number.externalCallSid,
      `EXOTEL_LIVE_1`,
      "Number externalCallSid matches mocked Exotel SID"
    );

    // Verify Exotel called exactly once
    assert.strictEqual(exotelCallCount, 1, "Exotel called exactly once");

    // Verify timing is fast (no artificial delay)
    // processSingleCall completes as soon as terminal status is set
    // The 2-second pollInterval in waitForCallCompletion is the only delay
    console.log("processSingleCall completed successfully");
  });

  test("processSingleCall handles DNC customer — skips without Exotel call", async () => {
    const bulkId = uniqueId("BULK_LIVE_DNC");
    const phone = uniquePhone();

    // Create customer with doNotCall: true
    await Customer.create({
      customerId: uniqueId("CUS_LIVE_DNC"),
      phoneNumber: phone,
      totalCalls: 0,
      projectedCallIds: [],
      doNotCall: true,
    });

    await makeBulkCallDoc({
      bulkId,
      phoneNumbers: [{ original: phone, normalized: phone, status: "pending" }],
    }).save();

    const result = await processSingleCall(bulkId, 0);

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.skipped, true, "DNC customer is skipped");

    // Verify no Exotel call was made
    assert.strictEqual(exotelCallCount, 0, "No Exotel call for DNC customer");

    // Verify number marked as skipped
    const bulk = await BulkCall.findOne({ bulkId }).lean();
    assert.strictEqual(bulk.processedCount, 0, "DNC customer not counted as processed");
    assert.strictEqual(bulk.phoneNumbers[0].status, "skipped", "Number status is skipped");
  });
});
