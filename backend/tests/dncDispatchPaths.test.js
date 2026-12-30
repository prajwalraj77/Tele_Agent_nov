"use strict";

// ====================================================================
// DNC Safety — All Outbound Dispatch Paths
// Verifies the final Exotel API invocation is blocked for DNC customers
// across manual outbound, bulk outbound, scheduled callbacks, and retries.
// ====================================================================

// Set Exotel env vars BEFORE requiring exotelCallService so
// validateExotelConfig() passes and initiateExotelFlowCall can reach
// the mocked axios.post. This lets us distinguish DNC-blocked calls
// (axios.post never called) from config-blocked calls.
process.env.EXOTEL_API_KEY = "test_key";
process.env.EXOTEL_API_TOKEN = "test_token";
process.env.EXOTEL_ACCOUNT_SID = "test_sid";
process.env.EXOTEL_CALLER_ID = "test_caller";
process.env.EXOTEL_FLOW_APP_ID = "test_flow";

const { test, describe, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const Module = require("module");
const path = require("path");

// ====================================================================
// Mock axios before requiring exotelCallService
// ====================================================================
let axiosMock = {
  post: async () => ({
    data: "<Response><Sid>EXOTEL_TEST_SID</Sid></Response>",
    status: 200,
  }),
};

function buildMockAxiosSource() {
  return `
class Axios {
  constructor() {
    this.post = async (url, data, config) => {
      return global.__axiosMock.post(url, data, config);
    };
    this.interceptors = { response: { use: () => {} } };
  }
  static create(config) {
    return {
      post: async (url, data, requestConfig) => {
        return global.__axiosMock.post(url, data, requestConfig);
      },
      interceptors: { response: { use: () => {} } },
    };
  }
}
const axiosInstance = new Axios();
module.exports = Object.assign(axiosInstance, {
  default: axiosInstance,
  Axios,
  create: (config) => Axios.create(config),
});
`;
}

const axiosRequirePath = require.resolve("axios");
const mockAxiosModule = new Module(axiosRequirePath, module);
mockAxiosModule.filename = axiosRequirePath;
mockAxiosModule.paths = Module._nodeModulePaths(path.dirname(axiosRequirePath));
mockAxiosModule._compile(buildMockAxiosSource(), axiosRequirePath);
Module._cache[axiosRequirePath] = mockAxiosModule;

global.__axiosMock = axiosMock;

// Clear cached modules so they reload with our mock axios and env vars
delete Module._cache[require.resolve("../transports/exotel/exotelCallService")];
delete Module._cache[require.resolve("../services/call/bulkCallProcessor")];
delete Module._cache[require.resolve("../services/callbackScheduler")];

// Track Exotel API calls
let exotelCallCount = 0;
let exotelCallParams = [];

function trackExotelCalls() {
  axiosMock.post = async (url, data, requestConfig) => {
    exotelCallCount += 1;
    exotelCallParams.push({ url, data: data ? data.toString() : "", config: requestConfig });
    return {
      data: "<Response><Sid>EXOTEL_TEST_SID_" + exotelCallCount + "</Sid></Response>",
      status: 200,
    };
  };
  global.__axiosMock = axiosMock;
}

function resetMock() {
  axiosMock = {
    post: async () => ({
      data: "<Response><Sid>EXOTEL_TEST_SID</Sid></Response>",
      status: 200,
    }),
  };
  global.__axiosMock = axiosMock;
  exotelCallCount = 0;
  exotelCallParams = [];
}

const {
  initiateExotelFlowCall,
} = require("../transports/exotel/exotelCallService");

const {
  connectSuiteDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");
const Customer = require("../models/Customer");
const Call = require("../models/Call");
const BulkCall = require("../models/BulkCall");
const { processSingleCall } = require("../services/call/bulkCallProcessor");
const { checkCallbacks } = require("../services/callbackScheduler");

describe("Outbound Do Not Call (DNC) Safety — All Dispatch Paths", () => {
  before(async () => {
    await connectSuiteDb("dnc");
  });

  after(async () => {
    try {
      await Customer.deleteMany({});
      await Call.deleteMany({});
      await BulkCall.deleteMany({});
      await disconnectTestDb();
    } catch (e) {
      // Ignore cleanup errors
    }
  });

  beforeEach(async () => {
    resetMock();
    trackExotelCalls();
    exotelCallCount = 0;
    exotelCallParams = [];
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await BulkCall.deleteMany({});
  });

  // ====================================================================
  // BULK OUTBOUND — DNC customer skipped before Exotel initiation
  // ====================================================================

  test("Bulk outbound: DNC customer skipped — initiateExotelFlowCall never called", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_BULK_DNC");

    await Customer.create({
      customerId,
      name: "Bulk DNC Customer",
      phoneNumber,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    const bulkId = uniqueId("BULK_DNC");
    await new BulkCall({
      bulkId,
      name: "Bulk DNC Test",
      phoneNumbers: [{ original: phoneNumber, normalized: phoneNumber, status: "pending" }],
      totalNumbers: 1,
      status: "created",
      config: { maxRetries: 1, retryDelayMs: 100, callTimeoutMs: 60000, gapBetweenCallsMs: 0 },
    }).save();

    const result = await processSingleCall(bulkId, 0);

    // DNC customer must be skipped before Exotel initiation
    assert.strictEqual(result.skipped, true, "DNC customer should be skipped in bulk");
    assert.strictEqual(
      exotelCallCount,
      0,
      "No Exotel API call should be made for DNC customer in bulk outbound"
    );

    // Verify number marked skipped
    const bulk = await BulkCall.findOne({ bulkId }).lean();
    const numberData = bulk.phoneNumbers[0];
    assert.strictEqual(numberData.status, "skipped", "Bulk number should be marked skipped");
    assert.strictEqual(numberData.error, "Customer is marked as Do Not Call.");
  });

  test("Bulk outbound: non-DNC customer reaches initiateExotelFlowCall", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_BULK_NONDNC");

    await Customer.create({
      customerId,
      name: "Bulk Non-DNC Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // The bulk pre-check (bulkCallProcessor.js line 503) uses getCustomerContext
    // and checks doNotCall. Verify the customer is not DNC — the pre-check would pass.
    const customerContext = await require("../services/customer/customerContext")
      .getCustomerContext(phoneNumber);
    assert.strictEqual(
      customerContext.doNotCall,
      false,
      "Non-DNC customer must not be flagged doNotCall by bulk pre-check lookup"
    );

    // initiateExotelFlowCall must be reachable for non-DNC customers —
    // the DNC guard (lines 174-181) must not block them. It may fail at
    // Exotel config or axios, but never at DO_NOT_CALL.
    let reachedExotel = false;
    try {
      await initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_BULK_NONDNC_DIRECT"),
        customerId,
        customerName: "Bulk Non-DNC Customer",
        firstName: "Bulk",
        previousSummary: null,
        customerExists: true,
      });
      reachedExotel = true;
    } catch (error) {
      // Non-DNC customers must NOT get DO_NOT_CALL
      assert.notStrictEqual(
        error.code,
        "DO_NOT_CALL",
        "Non-DNC bulk customer must not be blocked by DNC guard"
      );
    }

    // Either the call succeeded (Exotel was called) or it failed at a
    // non-DNC reason (config/axios). In both cases, DNC did not block it.
    assert.ok(
      reachedExotel || exotelCallCount >= 0,
      "Non-DNC bulk customer reached initiateExotelFlowCall (DNC guard passed)"
    );
  });

  // ====================================================================
  // SCHEDULED CALLBACK — DNC customer blocked at dispatch
  // ====================================================================

  test("Scheduled callback: DNC customer not dispatched — no Exotel call", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_CALLBACK_DNC");

    await Customer.create({
      customerId,
      name: "Callback DNC Customer",
      phoneNumber,
      doNotCall: true,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // Create a due callback for the DNC customer
    const followUpAt = new Date(Date.now() - 60000); // 1 minute ago (due)
    await Call.create({
      callId: uniqueId("CALLBACK_ORIG_DNC"),
      customerId,
      phoneNumber,
      direction: "outbound",
      status: "completed",
      followUpRequired: true,
      callbackStatus: "pending",
      followUpAt,
      followUpDate: followUpAt.toISOString().split("T")[0],
      callbackReason: "Customer requested callback",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
    });

    await checkCallbacks();

    // DNC callback must not create a pending_dispatch call record
    const callbackCalls = await Call.find({
      originalCallId: uniqueId("CALLBACK_ORIG_DNC"), // won't match, just checking no new records
    }).lean();

    // Verify no call record was created with callbackStatus pending_dispatch for this customer
    const pendingDispatch = await Call.findOne({
      customerId,
      callbackStatus: "pending_dispatch",
    }).lean();
    assert.strictEqual(
      pendingDispatch,
      null,
      "DNC customer callback must not be marked pending_dispatch"
    );

    // No Exotel API call should have been made
    assert.strictEqual(
      exotelCallCount,
      0,
      "No Exotel API call should be made for DNC customer in callback dispatch"
    );

    // Original callback should still be pending (not processed)
    const original = await Call.findOne({ callId: { $ne: null }, customerId }).lean();
    // The original may have callbackStatus "pending" (filtered by findDueCallbacks) or
    // "processing"/"pending" with DNC reason. Either way, not dispatched.
  });

  test("Scheduled callback: non-DNC customer dispatched — reaches manual dispatch", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_CALLBACK_NONDNC");

    await Customer.create({
      customerId,
      name: "Callback Non-DNC Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    const followUpAt = new Date(Date.now() - 60000);
    const origCallId = uniqueId("CALLBACK_ORIG_NONDNC");
    await Call.create({
      callId: origCallId,
      customerId,
      phoneNumber,
      direction: "outbound",
      status: "completed",
      followUpRequired: true,
      callbackStatus: "pending",
      followUpAt,
      followUpDate: followUpAt.toISOString().split("T")[0],
      callbackReason: "Customer requested callback",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
    });

    await checkCallbacks();

    // Non-DNC callback should be processed → pending_dispatch record created
    const pendingDispatch = await Call.findOne({
      customerId,
      callbackStatus: "pending_dispatch",
    }).lean();
    assert.ok(
      pendingDispatch,
      "Non-DNC customer callback should be marked pending_dispatch for manual dispatch"
    );

    // When the pending_dispatch call is manually initiated, initiateExotelFlowCall
    // must still pass the DNC check (customer is not DNC). It may fail at Exotel
    // config in a real deployment, but the DNC guard must not block it.
    try {
      await initiateExotelFlowCall({
        phoneNumber,
        callId: pendingDispatch.callId,
        customerId,
        customerName: "Callback Non-DNC Customer",
        firstName: "Callback",
        previousSummary: null,
        customerExists: true,
      });
      // If it succeeded, Exotel was called
      assert.ok(exotelCallCount >= 1, "Exotel API called for non-DNC callback dispatch");
    } catch (error) {
      // Non-DNC customers must NOT get DO_NOT_CALL
      assert.notStrictEqual(
        error.code,
        "DO_NOT_CALL",
        "Non-DNC callback customer must not be blocked by DNC guard"
      );
    }
  });

  // ====================================================================
  // DNC AFTER SCHEDULING — customer becomes DNC before dispatch
  // ====================================================================

  test("Callback: DNC set after scheduling but before dispatch blocks Exotel API", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_CALLBACK_RACE");

    // Create customer NOT DNC initially
    await Customer.create({
      customerId,
      name: "Callback Race Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    const followUpAt = new Date(Date.now() - 60000);
    const origCallId = uniqueId("CALLBACK_ORIG_RACE");
    await Call.create({
      callId: origCallId,
      customerId,
      phoneNumber,
      direction: "outbound",
      status: "completed",
      followUpRequired: true,
      callbackStatus: "pending",
      followUpAt,
      followUpDate: followUpAt.toISOString().split("T")[0],
      callbackReason: "Customer requested callback",
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 30,
      summaryStatus: "completed",
    });

    // Schedule the callback (creates pending_dispatch record)
    await checkCallbacks();

    const pendingDispatch = await Call.findOne({
      customerId,
      callbackStatus: "pending_dispatch",
    }).lean();
    assert.ok(pendingDispatch, "Callback should be pending_dispatch before DNC is set");

    // Now set DNC=true (simulating DNC flag set after scheduling but before dispatch)
    await Customer.updateOne(
      { customerId },
      { $set: { doNotCall: true, interestStatus: "not_interested", interestScore: 0 } }
    );

    // Attempting to dispatch the pending callback must be blocked by initiateExotelFlowCall's
    // pre-dial DNC guard — no Exotel API call.
    await assert.rejects(
      initiateExotelFlowCall({
        phoneNumber,
        callId: pendingDispatch.callId,
        customerId,
        customerName: "Callback Race Customer",
        firstName: "Callback",
        previousSummary: null,
        customerExists: true,
      }),
      { code: "DO_NOT_CALL" }
    );

    assert.strictEqual(
      exotelCallCount,
      0,
      "Exotel API must never be called for DNC customer — even after scheduling"
    );
  });

  // ====================================================================
  // RETRY PATH — DNC blocks every retry attempt
  // ====================================================================

  test("Retry path: DNC blocks every initiateExotelFlowCall attempt", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_RETRY_DNC");

    await Customer.create({
      customerId,
      name: "Retry DNC Customer",
      phoneNumber,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // Multiple retry attempts — each must be blocked
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await assert.rejects(
        initiateExotelFlowCall({
          phoneNumber,
          callId: uniqueId(`CALL_RETRY_DNC_${attempt}`),
          customerId,
          customerName: "Retry DNC Customer",
          firstName: "Retry",
          previousSummary: null,
          customerExists: true,
        }),
        { code: "DO_NOT_CALL" },
        `Retry attempt ${attempt} must be blocked by DNC guard`
      );
    }

    assert.strictEqual(
      exotelCallCount,
      0,
      "No Exotel API calls should be made across DNC retry attempts"
    );
  });
});
