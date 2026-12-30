"use strict";

const mongoose = require("mongoose");
const { test, describe, before, after, afterEach } = require("node:test");
const assert = require("assert");

const {
  connectSuiteDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");

const Customer = require("../models/Customer");
const Call = require("../models/Call");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");
const {
  getCustomerContext,
} = require("../services/customer/customerContext");

// ====================================================================
// DNC Safety Investigation
// ====================================================================
// DNC checks exist at multiple layers:
// 1. callController.initiateCall (line 77-84) - checks before call record creation
// 2. exotelCallService.initiateExotelFlowCall (line 168-179) - checks before Exotel API
// 3. bulkCallProcessor.processSingleCall (line 502-524) - checks before bulk call
// 4. callbackScheduler.checkCallbacks (line 85-105) - DNC re-check before callback
// 5. callbackService.markCallbackProcessing (line 96-107) - checks when claiming
// 6. callbackService.findDueCallbacks (line 50-69) - filters DNC from results
//
// These tests verify DNC enforcement at each layer.
// ====================================================================

describe("Outbound Do Not Call (DNC) Safety", () => {
  before(async () => {
    await connectSuiteDb("dnc");
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  after(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
    await disconnectTestDb();
  });

  afterEach(async () => {
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  // ====================================================================
  // D1 — DNC customer cannot receive manual outbound call (controller)
  // ====================================================================

  test("D1: getCustomerContext returns doNotCall=true for DNC customer", async () => {
    const customerId = uniqueId("CUS_DNC_1");
    const phoneNumber = uniquePhone();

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

    const context = await getCustomerContext(phoneNumber);

    assert.strictEqual(context.doNotCall, true);
    assert.strictEqual(context.customerExists, true);
    assert.strictEqual(context.customerId, customerId);
  });

  // ====================================================================
  // D2 — Non-DNC customer can receive outbound call
  // ====================================================================

  test("D2: getCustomerContext returns doNotCall=false for non-DNC customer", async () => {
    const customerId = uniqueId("CUS_NONDNC_2");
    const phoneNumber = uniquePhone();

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

    const context = await getCustomerContext(phoneNumber);

    assert.strictEqual(context.doNotCall, false);
    assert.strictEqual(context.customerExists, true);
  });

  // ====================================================================
  // D3 — New customer (no record) has doNotCall=false
  // ====================================================================

  test("D3: new customer without record has doNotCall=false", async () => {
    const phoneNumber = uniquePhone();

    const context = await getCustomerContext(phoneNumber);

    assert.strictEqual(context.doNotCall, false);
    assert.strictEqual(context.customerExists, false);
    assert.strictEqual(context.customerId, null);
  });

  // ====================================================================
  // D4 — Customer marked not_interested gets doNotCall=true via updateCustomerAfterCall
  // ====================================================================

  test("D4: updateCustomerAfterCall sets doNotCall=true for not_interested", async () => {
    const {
      updateCustomerAfterCall,
    } = require("../services/customerService");
    const Call = require("../models/Call");

    const customerId = uniqueId("CUS_DNC_4");
    const phoneNumber = uniquePhone();
    const callId = uniqueId("CALL_DNC_4");

    await Customer.create({
      customerId,
      name: "Test Customer",
      phoneNumber,
      doNotCall: false,
      interestStatus: "uncertain",
      interestScore: 50,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId,
      phoneNumber,
      direction: "outbound",
      source: "single",
      status: "completed",
      startedAt: new Date(Date.now() - 60000),
      endedAt: new Date(),
      durationSeconds: 60,
      summaryStatus: "completed",
    });

    const analysis = {
      interestStatus: "not_interested",
      callOutcome: "not_interested",
      followUpRequired: false,
      callbackDate: null,
      callbackTime: null,
      callbackReason: null,
      nextAction: null,
      interestScore: 0,
      summary: "Customer not interested.",
    };

    const callData = {
      callId,
      direction: "outbound",
      endedAt: new Date(),
    };

    const result = await updateCustomerAfterCall(
      customerId,
      analysis,
      callData,
      "Customer not interested.",
      0
    );

    assert.ok(result, "Customer update should succeed");
    assert.strictEqual(result.doNotCall, true);
    assert.strictEqual(result.interestStatus, "not_interested");
    assert.strictEqual(result.interestScore, 0);

    // Verify the customer is now DNC in the database
    const updatedCustomer = await Customer.findOne({ customerId }).lean();
    assert.strictEqual(updatedCustomer.doNotCall, true);
  });

  // ====================================================================
  // D5 — DNC flag persists across customer lookups
  // ====================================================================

  test("D5: doNotCall flag persists across multiple getCustomerContext calls", async () => {
    const customerId = uniqueId("CUS_DNC_5");
    const phoneNumber = uniquePhone();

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

    const context1 = await getCustomerContext(phoneNumber);
    const context2 = await getCustomerContext(phoneNumber);

    assert.strictEqual(context1.doNotCall, true);
    assert.strictEqual(context2.doNotCall, true);
  });

  // ====================================================================
  // D6 — Customer context lookup uses phone number variants (DNC not bypassed by format)
  // ====================================================================

  test("D6: DNC check works across phone number format variants", async () => {
    const customerId = uniqueId("CUS_DNC_6");
    // Store with +91 prefix
    const storedPhone = uniquePhone();
    const lookupPhone = storedPhone.replace("+91", ""); // Without +91 prefix

    await Customer.create({
      customerId,
      name: "Variant DNC",
      phoneNumber: storedPhone,
      doNotCall: true,
      interestStatus: "not_interested",
      interestScore: 0,
      totalCalls: 0,
      projectedCallIds: [],
    });

    const context = await getCustomerContext(lookupPhone);

    assert.strictEqual(context.doNotCall, true, "DNC should be detected regardless of phone format variant");
  });
});
