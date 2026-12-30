// ====================================================================
// COMPLETE SYNTHETIC PERSISTENCE VERIFICATION
// ====================================================================
// Tests the complete post-call finalization pipeline with real NVIDIA API:
// Call finalization → NVIDIA analysis → MongoDB persistence → Customer projection
// ====================================================================

require("dotenv").config({ path: require("path").resolve("backend/.env") });

const Module = require("module");
const path = require("path");

// ====================================================================
// Mock @google/genai to force NVIDIA as primary (Gemini quota-exhausted)
// ====================================================================

function buildMockGenAISource() {
  return `
class GoogleGenAI {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.models = {
      generateContent: async () => {
        const err = new Error("You exceeded your current quota");
        err.status = 429;
        err.response = { status: 429, data: { error: { code: 429, message: "Quota exceeded" } } };
        throw err;
      },
    };
  }
}
module.exports = { GoogleGenAI };
`;
}

const genaiRequirePath = require.resolve("@google/genai");
const mockGenAIModule = new Module(genaiRequirePath, module);
mockGenAIModule.filename = genaiRequirePath;
mockGenAIModule.paths = Module._nodeModulePaths(path.dirname(genaiRequirePath));
mockGenAIModule._compile(buildMockGenAISource(), genaiRequirePath);
Module._cache[genaiRequirePath] = mockGenAIModule;

// Clear callAnalysis from cache so it reloads with our mock
delete Module._cache[require.resolve("../services/callAnalysis")];

const { analyzeCall } = require("../services/callAnalysis");
const {
  connectSuiteDb,
  disconnectTestDb,
  uniqueId,
  uniquePhone,
} = require("./testDbHelper");
const Call = require("../models/Call");
const Customer = require("../models/Customer");
const CallIdempotencyLedger = require("../models/CallIdempotencyLedger");

// ====================================================================
// SYNTHETIC TEST CALL
// ====================================================================
const testConversation = [
  { type: "user", text: "Namaskara, Tejo EV range eshtu?", turnId: 1, status: "completed", timestamp: Date.now(), eventSequence: 1 },
  { type: "assistant", text: "Tejo EV range is 120 kilometers on a single charge.", turnId: 2, status: "completed", timestamp: Date.now() + 1000, eventSequence: 2 },
  { type: "user", text: "Price eshtu? Test ride madabahude?", turnId: 3, status: "completed", timestamp: Date.now() + 2000, eventSequence: 3 },
  { type: "assistant", text: "Price starts at 95,000 rupees. Yes, test rides are available at our showroom.", turnId: 4, status: "completed", timestamp: Date.now() + 3000, eventSequence: 4 },
  { type: "user", text: "Nanna nimma nanna numberge shukravara kale kiri. Callback maadthiri.", turnId: 5, status: "completed", timestamp: Date.now() + 4000, eventSequence: 5 },
];

const TEST_CALL_ID = uniqueId("CALL_PERSIST");
const TEST_CUSTOMER_ID = uniqueId("CUS_PERSIST");
const TEST_PHONE = uniquePhone();

// ====================================================================
// MAIN TEST
// ====================================================================

async function main() {
  await connectSuiteDb("provider");

  console.log("=".repeat(70));
  console.log("COMPLETE SYNTHETIC PERSISTENCE VERIFICATION");
  console.log("Real NVIDIA API → MongoDB → Customer projection");
  console.log("=".repeat(70));
  console.log("");

  // Step 1: Create Customer record (simulating pre-existing customer)
  console.log("\n--- Step 1: Create Customer ---");
  await Customer.create({
    customerId: TEST_CUSTOMER_ID,
    name: "Test Persistence Customer",
    phoneNumber: `+91${TEST_PHONE.replace(/\D/g, "")}`,
    totalCalls: 0,
    projectedCallIds: [],
    interestScore: 50,
    interestStatus: "uncertain",
    doNotCall: false,
  });
  console.log(`Customer created: ${TEST_CUSTOMER_ID}`);

  // Step 2: Create Call document (pre-finalization state)
  console.log("\n--- Step 2: Create Call Document ---");
  await Call.create({
    callId: TEST_CALL_ID,
    customerId: TEST_CUSTOMER_ID,
    phoneNumber: `+91${TEST_PHONE.replace(/\D/g, "")}`,
    direction: "outbound",
    source: "single",
    status: "completed",
    startedAt: new Date(Date.now() - 300000),
    endedAt: new Date(),
    durationSeconds: 300,
    summaryStatus: "pending",
    conversation: testConversation,
  });
  console.log(`Call created: ${TEST_CALL_ID}`);

  // Step 3: Run post-call analysis through callAnalysis.js (real NVIDIA)
  console.log("\n--- Step 3: Run Post-Call Analysis (NVIDIA) ---");
  const analysisStartTime = Date.now();
  const analysisResult = await analyzeCall(testConversation);
  const analysisLatencyMs = Date.now() - analysisStartTime;
  console.log(`Analysis completed in ${analysisLatencyMs}ms`);
  console.log(`Provider: ${analysisResult._provider}`);
  console.log(`Model: ${analysisResult._model}`);
  console.log(`Interest: ${analysisResult.interestStatus}`);
  console.log(`Outcome: ${analysisResult.callOutcome}`);
  console.log(`Follow-up: ${analysisResult.followUpRequired}`);

  // Step 4: Finalize call (persist to MongoDB)
  console.log("\n--- Step 4: Finalize Call (Persist to MongoDB) ---");
  const { finalizeCall } = require("../services/call/callFinalizer");
  const finalizeStartTime = Date.now();
  const finalizedCall = await finalizeCall({
    callId: TEST_CALL_ID,
    customerId: TEST_CUSTOMER_ID,
    customerName: "Test Persistence Customer",
    phoneNumber: `+91${TEST_PHONE.replace(/\D/g, "")}`,
    direction: "outbound",
    source: "single",
    conversation: testConversation,
    reason: "call_completed",
    callOutcome: analysisResult.callOutcome,
  });
  const finalizeLatencyMs = Date.now() - finalizeStartTime;
  console.log(`Finalization completed in ${finalizeLatencyMs}ms`);

  // Step 5: Verify Call document persistence
  console.log("\n--- Step 5: Verify Call Document ---");
  const savedCall = await Call.findOne({ callId: TEST_CALL_ID }).lean();
  console.log(`summaryStatus: ${savedCall.summaryStatus}`);
  console.log(`interestStatus: ${savedCall.interestStatus}`);
  console.log(`interestScore: ${savedCall.interestScore}`);
  console.log(`callOutcome: ${savedCall.callOutcome}`);
  console.log(`followUpRequired: ${savedCall.followUpRequired}`);
  console.log(`callbackReason: ${savedCall.callbackReason}`);
  console.log(`nextAction: ${savedCall.nextAction}`);
  console.log(`analysisProvider: ${savedCall.analysisProvider}`);
  console.log(`analysisModel: ${savedCall.analysisModel}`);
  console.log(`analysisLatencyMs: ${savedCall.analysisLatencyMs}`);
  console.log(`customerProjectionApplied: ${savedCall.customerProjectionApplied}`);

  // Step 6: Verify Customer projection
  console.log("\n--- Step 6: Verify Customer Projection ---");
  const savedCustomer = await Customer.findOne({ customerId: TEST_CUSTOMER_ID }).lean();
  console.log(`totalCalls: ${savedCustomer.totalCalls}`);
  console.log(`interestStatus: ${savedCustomer.interestStatus}`);
  console.log(`interestScore: ${savedCustomer.interestScore}`);
  console.log(`followUpRequired: ${savedCustomer.followUpRequired}`);
  console.log(`callbackReason: ${savedCustomer.callbackReason}`);
  console.log(`nextAction: ${savedCustomer.nextAction}`);
  console.log(`latestCallId: ${savedCustomer.latestCallId}`);
  console.log(`projectedCallIds: ${savedCustomer.projectedCallIds}`);

  // Step 7: Verify idempotency ledger
  console.log("\n--- Step 7: Verify Idempotency Ledger ---");
  const ledger = await CallIdempotencyLedger.findOne({ callId: TEST_CALL_ID }).lean();
  console.log(`ledger status: ${ledger.status}`);

  // Step 8: Duplicate finalization (should not duplicate)
  console.log("\n--- Step 8: Duplicate Finalization ---");
  const customerBeforeDup = await Customer.findOne({ customerId: TEST_CUSTOMER_ID }).lean();
  const callsBeforeDup = customerBeforeDup.totalCalls;
  const projectedBeforeDup = customerBeforeDup.projectedCallIds.length;

  await finalizeCall({
    callId: TEST_CALL_ID,
    customerId: TEST_CUSTOMER_ID,
    customerName: "Test Persistence Customer",
    phoneNumber: `+91${TEST_PHONE.replace(/\D/g, "")}`,
    direction: "outbound",
    source: "single",
    conversation: testConversation,
    reason: "call_completed",
    callOutcome: analysisResult.callOutcome,
  });

  const customerAfterDup = await Customer.findOne({ customerId: TEST_CUSTOMER_ID }).lean();
  console.log(`totalCalls before: ${callsBeforeDup}, after: ${customerAfterDup.totalCalls}`);
  console.log(`projectedCallIds before: ${projectedBeforeDup}, after: ${customerAfterDup.projectedCallIds.length}`);
  console.log(`No duplicate: ${customerAfterDup.totalCalls === callsBeforeDup && customerAfterDup.projectedCallIds.length === projectedBeforeDup}`);

  // Summary
  console.log("\n" + "=".repeat(70));
  console.log("PERSISTENCE VERIFICATION SUMMARY");
  console.log("=".repeat(70));

  const allPassed =
    savedCall.summaryStatus === "completed" &&
    savedCall.analysisProvider === "nvidia" &&
    savedCall.analysisModel === "nvidia/nemotron-3.5-lightning-30b-a3b" &&
    savedCall.analysisLatencyMs != null &&
    savedCall.analysisLatencyMs > 0 &&
    savedCall.interestStatus === "interested" &&
    savedCall.callOutcome === "callback_requested" &&
    savedCall.customerProjectionApplied === true &&
    savedCustomer.totalCalls === 1 &&
    savedCustomer.interestStatus === "interested" &&
    savedCustomer.latestCallId === TEST_CALL_ID &&
    savedCustomer.projectedCallIds.includes(TEST_CALL_ID) &&
    ledger.status === "completed" &&
    customerAfterDup.totalCalls === callsBeforeDup &&
    customerAfterDup.projectedCallIds.length === projectedBeforeDup;

  console.log(`All checks passed: ${allPassed}`);

  if (!allPassed) {
    process.exit(1);
  }

  await disconnectTestDb();
  console.log("\nPERSISTENCE VERIFICATION COMPLETE");
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
