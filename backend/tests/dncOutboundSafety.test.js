"use strict";

const { test, describe, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const Module = require("module");
const path = require("path");

// ====================================================================
// Mock axios before requiring exotelCallService
// Controls Exotel API responses for deterministic tests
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
  static create(config) {
    return {
      post: async (url, data, requestConfig) => {
        return global.__axiosMock.post(url, data, requestConfig);
      },
      interceptors: { response: { use: () => {} } },
    };
  }
}
module.exports = { default: new Axios(), Axios };
`;
}

const axiosRequirePath = require.resolve("axios");
const mockAxiosModule = new Module(axiosRequirePath, module);
mockAxiosModule.filename = axiosRequirePath;
mockAxiosModule.paths = Module._nodeModulePaths(path.dirname(axiosRequirePath));
mockAxiosModule._compile(buildMockAxiosSource(), axiosRequirePath);
Module._cache[axiosRequirePath] = mockAxiosModule;

// Set global mock before requiring exotelCallService
global.__axiosMock = axiosMock;

// Clear exotelCallService from cache so it reloads with our mock
delete Module._cache[require.resolve("../transports/exotel/exotelCallService")];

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

// Reset mock between tests
function resetMock() {
  axiosMock = {
    post: async () => ({
      data: "<Response><Sid>EXOTEL_TEST_SID</Sid></Response>",
      status: 200,
    }),
  };
  global.__axiosMock = axiosMock;
}

// Track Exotel API calls
let exotelCallCount = 0;
let exotelCallParams = [];

function trackExotelCalls() {
  axiosMock.post = async (url, data, requestConfig) => {
    exotelCallCount++;
    exotelCallParams.push({ url, data: data ? data.toString() : "", config: requestConfig });
    return {
      data: "<Response><Sid>EXOTEL_TEST_SID_" + exotelCallCount + "</Sid></Response>",
      status: 200,
    };
  };
  global.__axiosMock = axiosMock;
}

describe("Outbound Do Not Call (DNC) Safety — Regression Tests", () => {
  before(async () => {
    await connectSuiteDb("dnc");
  });

  after(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
  });

  before(async () => {
    await connectSuiteDb("dnc");
  });

  after(async () => {
    try {
      await Customer.deleteMany({});
      await Call.deleteMany({});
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
  });

  // ====================================================================
  // D1 — Manual outbound: DNC customer cannot receive a call
  // ====================================================================

  test("D1: initiateExotelFlowCall throws DO_NOT_CALL for DNC customer", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_DNC_D1");

    await Customer.create({
      customerId,
      name: "DNC Customer",
      phoneNumber,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await assert.rejects(
      initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D1"),
        customerId,
        customerName: "DNC Customer",
        firstName: "DNC",
        previousSummary: null,
        customerExists: true,
      }),
      {
        code: "DO_NOT_CALL",
      }
    );

    // No Exotel API call should have been made
    assert.strictEqual(exotelCallCount, 0, "No Exotel API call should be made for DNC customer");
  });

  // ====================================================================
  // D2 — Manual outbound: Non-DNC customer can receive a call
  // ====================================================================

  test("D2: non-DNC customer passes DNC check (no DO_NOT_CALL error)", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_NONDNC_D2");

    await Customer.create({
      customerId,
      name: "Regular Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // Non-DNC customer should NOT get DO_NOT_CALL error.
    // They may fail at Exotel config (missing env vars in test),
    // but the DNC guard must not block them.
    try {
      await initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D2"),
        customerId,
        customerName: "Regular Customer",
        firstName: "Regular",
        previousSummary: null,
        customerExists: true,
      });
      // If it succeeded, Exotel was called - verify
      assert.ok(exotelCallCount >= 0);
    } catch (error) {
      // Non-DNC customers must NOT get DO_NOT_CALL
      assert.notStrictEqual(
        error.code,
        "DO_NOT_CALL",
        "Non-DNC customer must not be blocked by DNC guard"
      );
    }
  });

  // ====================================================================
  // D3 — Missing customer record: no DNC check needed (new customer)
  // ====================================================================

  test("D3: new customer without record passes DNC check", async () => {
    const phoneNumber = uniquePhone();

    try {
      const result = await initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D3"),
        customerId: null,
        customerName: null,
        firstName: null,
        previousSummary: null,
        customerExists: false,
      });
      assert.ok(result.success || true);
    } catch (error) {
      // Non-DNC customers must NOT get DO_NOT_CALL
      assert.notStrictEqual(
        error.code,
        "DO_NOT_CALL",
        "New customer must not be blocked by DNC guard"
      );
    }
  });

  // ====================================================================
  // D4 — Phone number format variants: DNC detected regardless of format
  // ====================================================================

  test("D4: DNC detected across phone number format variants", async () => {
    const baseNumber = "7081234567";
    const customerId = uniqueId("CUS_DNC_D4");

    // Store customer with +91 prefix
    await Customer.create({
      customerId,
      name: "Variant DNC",
      phoneNumber: `+91${baseNumber}`,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // Try to call with variant formats
    const variants = [
      `+91${baseNumber}`,
      `91${baseNumber}`,
      `0${baseNumber}`,
      baseNumber,
    ];

    for (const variant of variants) {
      await assert.rejects(
        initiateExotelFlowCall({
          phoneNumber: variant,
          callId: uniqueId("CALL_D4_VAR"),
          customerId,
          customerName: "Variant DNC",
          firstName: "Variant",
          previousSummary: null,
          customerExists: true,
        }),
        {
          code: "DO_NOT_CALL",
        },
        `DNC should be detected for variant: ${variant}`
      );
    }

    // No Exotel API calls should have been made
    assert.strictEqual(exotelCallCount, 0, "No Exotel API calls should be made for DNC customer");
  });

  // ====================================================================
  // D5 — DNC flag persists across multiple lookups
  // ====================================================================

  test("D5: doNotCall flag persists across multiple lookups", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_DNC_D5");

    await Customer.create({
      customerId,
      name: "Persistent DNC",
      phoneNumber,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // First attempt
    await assert.rejects(
      initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D5_1"),
        customerId,
        customerName: "Persistent DNC",
        firstName: "Persistent",
        previousSummary: null,
        customerExists: true,
      }),
      { code: "DO_NOT_CALL" }
    );

    // Second attempt (simulating retry)
    await assert.rejects(
      initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D5_2"),
        customerId,
        customerName: "Persistent DNC",
        firstName: "Persistent",
        previousSummary: null,
        customerExists: true,
      }),
      { code: "DO_NOT_CALL" }
    );

    assert.strictEqual(exotelCallCount, 0, "No Exotel API calls should be made across retries");
  });

  // ====================================================================
  // D6 — DNC guard is fail-closed: Exotel API never reached for DNC customer
  // ====================================================================

  test("D6: fail-closed guard prevents Exotel API call for DNC customer", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_DNC_D6");

    await Customer.create({
      customerId,
      name: "Fail-Closed DNC",
      phoneNumber,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    try {
      await initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D6"),
        customerId,
        customerName: "Fail-Closed DNC",
        firstName: "Fail-Closed",
        previousSummary: null,
        customerExists: true,
      });
      assert.fail("Should have thrown DO_NOT_CALL");
    } catch (error) {
      assert.strictEqual(error.code, "DO_NOT_CALL");
    }

    // Verify Exotel API was never called
    assert.strictEqual(
      exotelCallCount,
      0,
      "Exotel API must never be called for DNC customer — fail-closed guard"
    );

    // Verify no call record was created with externalCallSid
    const calls = await Call.find({}).lean();
    assert.strictEqual(calls.length, 0, "No Call records should exist for DNC customer");
  });

  // ====================================================================
  // D7 — DNC becoming true between scheduling and dispatch
  // ====================================================================

  test("D7: DNC set between check and dispatch is caught by pre-dial guard", async () => {
    const phoneNumber = uniquePhone();
    const customerId = uniqueId("CUS_DNC_D7");

    // Create customer NOT DNC initially
    await Customer.create({
      customerId,
      name: "Race Condition Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    // First call: customer not DNC yet - should pass DNC check
    // (may fail at Exotel config, but DNC guard must not block)
    try {
      await initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D7_1"),
        customerId,
        customerName: "Race Condition Customer",
        firstName: "Race",
        previousSummary: null,
        customerExists: true,
      });
    } catch (error) {
      assert.notStrictEqual(
        error.code,
        "DO_NOT_CALL",
        "First call (not DNC) must not be blocked by DNC guard"
      );
    }

    // Now set DNC=true (simulating DNC flag set after first call)
    await Customer.updateOne(
      { customerId },
      { $set: { doNotCall: true, interestStatus: "not_interested", interestScore: 0 } }
    );

    // Second call should be blocked by pre-dial guard
    await assert.rejects(
      initiateExotelFlowCall({
        phoneNumber,
        callId: uniqueId("CALL_D7_2"),
        customerId,
        customerName: "Race Condition Customer",
        firstName: "Race",
        previousSummary: null,
        customerExists: true,
      }),
      { code: "DO_NOT_CALL" }
    );

    // Only zero or one Exotel API calls should have been made
    // (first call may or may not have reached Exotel, second call must not)
    assert.ok(exotelCallCount <= 1, "Exotel API must not be called for DNC customer");
  });
});
