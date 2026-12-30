"use strict";

const { test, describe, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const mongoose = require("mongoose");
const path = require("path");

const {
  connectSuiteDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");

const { verifyCallPersistence, generateVerificationReport, saveVerificationReport } = require("../services/call/postCallVerification");
const Call = require("../models/Call");
const Customer = require("../models/Customer");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");

const REPORT_PATH = path.resolve(
  process.cwd(),
  "backend/tests/reports/post-call-analysis-report.json",
);

describe("Post-Call Persistence Verification (MongoDB read-back)", () => {
  const verificationResults = [];

  before(async () => {
    await connectSuiteDb("verification");
    await Customer.deleteMany({});
    await Call.deleteMany({});
    await CallIdempotencyLedger.deleteMany({});
  });

  after(async () => {
    // Save the structured JSON report after all tests
    const report = generateVerificationReport(verificationResults);
    saveVerificationReport(report, REPORT_PATH);
    console.log(`\nVerification report saved to: ${REPORT_PATH}`);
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
  // V1 — Successful analysis saved and read back from MongoDB
  // ====================================================================

  test("V1: successful analysis persisted to Call document and Customer projection", async () => {
    const customerId = uniqueId("CUS_VERIFY_1");
    const callId = uniqueId("CALL_VERIFY_1");
    const phoneNumber = uniquePhone();

    // Create Customer with projectedCallIds (simulating what updateCustomerAfterCall does)
    await Customer.create({
      customerId,
      name: "Test Customer",
      phoneNumber,
      totalCalls: 1,
      projectedCallIds: [callId],
      interestScore: 85,
      interestStatus: "interested",
      followUpRequired: true,
      followUpDate: new Date("2026-12-30T00:00:00.000Z"),
      callbackReason: "Customer requested callback",
      doNotCall: false,
    });

    // Create Call with analysis fields (simulating post-finalization state)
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
      summary: "Customer inquired about Tejo EV pricing and showed interest.",
      summaryStatus: "completed",
      interestStatus: "interested",
      interestScore: 85,
      callOutcome: "callback_requested",
      followUpRequired: true,
      followUpDate: new Date("2026-12-30T00:00:00.000Z"),
      callbackReason: "Customer requested callback",
      nextAction: "Schedule callback",
      customerProjectionApplied: true,
      conversation: [
        { type: "user", text: "Hello, what is the price?", turnId: 1, status: "completed", timestamp: Date.now(), eventSequence: 1 },
        { type: "assistant", text: "Price starts at 95,000 rupees.", turnId: 2, status: "completed", timestamp: Date.now(), eventSequence: 2 },
      ],
    });

    const expectedAnalysis = {
      summary: "Customer inquired about Tejo EV pricing and showed interest.",
      interestStatus: "interested",
      interestScore: 85,
      callOutcome: "callback_requested",
      followUpRequired: true,
      followUpDate: "2026-12-30T00:00:00.000Z",
      callbackReason: "Customer requested callback",
      nextAction: "Schedule callback",
    };

    const result = await verifyCallPersistence({
      callId,
      expectedAnalysis,
      expectedCustomerId: customerId,
      testName: "V1: successful analysis persistence",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      fallbackOccurred: false,
      durationMs: 2450,
    });

    verificationResults.push(result);

    assert.strictEqual(result.status, "passed", `Verification failed: ${JSON.stringify(result.verificationDetails)}`);
    assert.strictEqual(result.persistenceVerified, true);
    assert.strictEqual(result.customerProjectionVerified, true);
    assert.strictEqual(result.verificationDetails.callDocumentFound, true);
    assert.strictEqual(result.verificationDetails.customerDocumentFound, true);
    assert.strictEqual(result.verificationDetails.fieldMismatches.length, 0);
    assert.strictEqual(result.verificationDetails.missingFields.length, 0);
  });

  // ====================================================================
  // V2 — Analysis failure recorded as failed (not silently completed)
  // ====================================================================

  test("V2: failed analysis is recorded with summaryStatus=failed and error", async () => {
    const customerId = uniqueId("CUS_VERIFY_2");
    const callId = uniqueId("CALL_VERIFY_2");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId,
      name: "Test Customer",
      phoneNumber,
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
      durationSeconds: 30,
      summary: "Analysis failed: provider error.",
      summaryStatus: "failed",
      interestScore: null,
      analysisError: "All models unavailable",
      analysisFailedAt: new Date(),
      customerProjectionApplied: false,
      conversation: [],
    });

    const result = await verifyCallPersistence({
      callId,
      expectedAnalysis: null, // No analysis expected — call failed
      expectedCustomerId: customerId,
      testName: "V2: failed analysis persistence",
      provider: "gemini",
      model: "gemini-3.8-flash",
      fallbackOccurred: true,
      durationMs: 15000,
      errorCode: "PROVIDER_FAILURE",
    });

    verificationResults.push(result);

    assert.strictEqual(result.status, "passed", `Verification failed: ${JSON.stringify(result.verificationDetails)}`);
    assert.strictEqual(result.persistenceVerified, true);
    assert.strictEqual(result.verificationDetails.callDocumentFields.summaryStatus, "failed");
    assert.strictEqual(result.verificationDetails.callDocumentFields.customerProjectionApplied, false);
    assert.strictEqual(result.verificationDetails.fieldMismatches.length, 0);
  });

  // ====================================================================
  // V3 — Missing call document (not persisted)
  // ====================================================================

  test("V3: missing call document detected as verification failure", async () => {
    const callId = uniqueId("CALL_VERIFY_MISSING");

    const result = await verifyCallPersistence({
      callId,
      expectedAnalysis: null,
      expectedCustomerId: null,
      testName: "V3: missing call document",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });

    verificationResults.push(result);

    assert.strictEqual(result.status, "failed");
    assert.strictEqual(result.errorCode, "CALL_NOT_FOUND");
    assert.strictEqual(result.persistenceVerified, false);
    assert.strictEqual(result.verificationDetails.callDocumentFound, false);
  });

  // ====================================================================
  // V4 — Field mismatch detected
  // ====================================================================

  test("V4: field mismatch between expected and persisted analysis", async () => {
    const customerId = uniqueId("CUS_VERIFY_4");
    const callId = uniqueId("CALL_VERIFY_4");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId,
      name: "Test Customer",
      phoneNumber,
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
      durationSeconds: 45,
      summary: "Wrong summary persisted.",
      summaryStatus: "completed",
      interestStatus: "uncertain", // Mismatch: expected "interested"
      interestScore: 30, // Mismatch: expected 85
      callOutcome: "normal", // Mismatch: expected "callback_requested"
      followUpRequired: false, // Mismatch: expected true
      customerProjectionApplied: false, // Mismatch: expected true
      conversation: [],
    });

    const expectedAnalysis = {
      summary: "Customer inquired about Tejo EV pricing and showed interest.",
      interestStatus: "interested",
      interestScore: 85,
      callOutcome: "callback_requested",
      followUpRequired: true,
      followUpDate: "2026-12-30",
      callbackReason: "Customer requested callback",
      nextAction: "Schedule callback",
    };

    const result = await verifyCallPersistence({
      callId,
      expectedAnalysis,
      expectedCustomerId: customerId,
      testName: "V4: field mismatch detection",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });

    verificationResults.push(result);

    assert.strictEqual(result.status, "failed");
    assert.strictEqual(result.persistenceVerified, false);
    assert.ok(result.verificationDetails.fieldMismatches.length > 0, "Should detect field mismatches");

    // Verify specific mismatches are captured
    const mismatchFields = result.verificationDetails.fieldMismatches.map((m) => m.field);
    assert.ok(mismatchFields.includes("summary"), "Should detect summary mismatch");
    assert.ok(mismatchFields.includes("interestStatus"), "Should detect interestStatus mismatch");
    assert.ok(mismatchFields.includes("interestScore"), "Should detect interestScore mismatch");
    assert.ok(mismatchFields.includes("callOutcome"), "Should detect callOutcome mismatch");
    assert.ok(mismatchFields.includes("followUpRequired"), "Should detect followUpRequired mismatch");
    assert.ok(mismatchFields.includes("customerProjectionApplied"), "Should detect projection mismatch");
  });

  // ====================================================================
  // V5 — Customer projection not applied when analysis fails
  // ====================================================================

  test("V5: customer projection not applied when analysis fails", async () => {
    const customerId = uniqueId("CUS_VERIFY_5");
    const callId = uniqueId("CALL_VERIFY_5");
    const phoneNumber = uniquePhone();

    await Customer.create({
      customerId,
      name: "Test Customer",
      phoneNumber,
      totalCalls: 0,
      projectedCallIds: [],
    });

    await Call.create({
      callId,
      customerId,
      phoneNumber,
      direction: "inbound",
      source: "single",
      status: "completed",
      startedAt: new Date(Date.now() - 60000),
      endedAt: new Date(),
      durationSeconds: 20,
      summary: "Analysis failed.",
      summaryStatus: "failed",
      analysisError: "Provider timeout",
      customerProjectionApplied: false,
      conversation: [],
    });

    const result = await verifyCallPersistence({
      callId,
      expectedAnalysis: null,
      expectedCustomerId: customerId,
      testName: "V5: no customer projection on failure",
      provider: "gemini",
      model: "gemini-3.6-flash",
      fallbackOccurred: false,
      durationMs: 15000,
      errorCode: "PROVIDER_TIMEOUT",
    });

    verificationResults.push(result);

    assert.strictEqual(result.status, "passed");
    assert.strictEqual(result.verificationDetails.callDocumentFields.customerProjectionApplied, false);
    // Customer should NOT have this callId in projectedCallIds since projection didn't run
    const customerDoc = await Customer.findOne({ customerId }).lean();
    assert.ok(
      !customerDoc.projectedCallIds || !customerDoc.projectedCallIds.includes(callId),
      "Call ID should not be in projectedCallIds when projection failed"
    );
  });
});
