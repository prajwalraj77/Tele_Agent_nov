// ============================================================
// POST-CALL VERIFICATION
// ============================================================
// Automated verification that post-call analysis results are
// correctly persisted to MongoDB and readable back.
// Reads the saved Call document and Customer projection back
// from the database and compares against expected values.
// ============================================================

const fs = require("fs");
const path = require("path");

const Call = require("../../models/Call");
const Customer = require("../../models/Customer");

// Normalized analysis schema fields that must be present on the Call document
const CALL_ANALYSIS_FIELDS = [
  "summary",
  "interestStatus",
  "interestScore",
  "callOutcome",
  "followUpRequired",
  "followUpDate",
  "callbackReason",
  "nextAction",
  "summaryStatus",
  "customerProjectionApplied",
];

// Customer projection fields that should be updated after analysis
const CUSTOMER_PROJECTION_FIELDS = [
  "latestCallId",
  "latestCallAt",
  "conversationSummary",
  "interestStatus",
  "interestScore",
  "followUpRequired",
  "followUpDate",
  "callbackReason",
  "doNotCall",
];

// ============================================================
// Verify a single call's persistence
// ============================================================
// Reads Call and Customer documents from MongoDB and compares
// against expected analysis values. Returns a structured
// verification result suitable for JSON reporting.
// ============================================================
async function verifyCallPersistence({
  callId,
  expectedAnalysis = null,
  expectedCustomerId = null,
  testName = null,
  provider = null,
  model = null,
  fallbackOccurred = false,
  durationMs = null,
  errorCode = null,
}) {
  const startTime = Date.now();

  const result = {
    testName,
    provider,
    model,
    callId,
    status: "unknown",
    errorCode: null,
    durationMs: null,
    fallbackOccurred: !!fallbackOccurred,
    persistenceVerified: false,
    customerProjectionVerified: false,
    verificationDetails: {
      callDocumentFound: false,
      callDocumentFields: {},
      customerDocumentFound: false,
      customerDocumentFields: {},
      fieldMismatches: [],
      missingFields: [],
      stages: [],
    },
    readBackDurationMs: null,
  };

  const stage = (name, success, detail = null) => {
    result.verificationDetails.stages.push({
      name,
      success,
      detail,
      timestamp: Date.now(),
    });
  };

  try {
    // ---- Stage 1: Read Call document from MongoDB ----
    const callReadStart = Date.now();
    const callDoc = await Call.findOne({ callId }).lean();
    const callReadDuration = Date.now() - callReadStart;

    if (!callDoc) {
      result.status = "failed";
      result.errorCode = "CALL_NOT_FOUND";
      result.verificationDetails.stages.push({
        name: "call_read_back",
        success: false,
        detail: `Call document ${callId} not found in MongoDB`,
        timestamp: Date.now(),
      });
      result.durationMs = Date.now() - startTime;
      result.readBackDurationMs = callReadDuration;
      return result;
    }

    result.verificationDetails.callDocumentFound = true;
    stage("call_read_back", true, `Read Call document in ${callReadDuration}ms`);

    // ---- Stage 2: Verify Call document analysis fields ----
    const callFields = {};
    const mismatches = [];
    const missing = [];

    for (const field of CALL_ANALYSIS_FIELDS) {
      callFields[field] = callDoc[field];
      if (callDoc[field] === undefined) {
        missing.push(field);
      }
    }

    result.verificationDetails.callDocumentFields = callFields;
    result.verificationDetails.missingFields = missing;

    // Determine if analysis succeeded or failed based on summaryStatus
    const analysisSucceeded = callDoc.summaryStatus === "completed";

    if (expectedAnalysis) {
      const fieldMap = {
        summary: "summary",
        interestStatus: "interestStatus",
        interestScore: "interestScore",
        callOutcome: "callOutcome",
        followUpRequired: "followUpRequired",
        followUpDate: "followUpDate",
        callbackReason: "callbackReason",
        nextAction: "nextAction",
      };

      for (const [analysisField, callField] of Object.entries(fieldMap)) {
        const expectedValue = expectedAnalysis[analysisField];
        let actualValue = callDoc[callField];

        // Normalize Date objects to ISO strings for comparison
        if (actualValue instanceof Date) {
          actualValue = actualValue.toISOString();
        }

        if (expectedValue !== actualValue) {
          mismatches.push({
            field: callField,
            expected: expectedValue,
            actual: actualValue,
          });
        }
      }

      if (analysisSucceeded) {
        // Verify summaryStatus is "completed" when analysis succeeded
        if (callDoc.summaryStatus !== "completed") {
          mismatches.push({
            field: "summaryStatus",
            expected: "completed",
            actual: callDoc.summaryStatus,
          });
        }

        // Verify customerProjectionApplied flag when analysis succeeded
        if (callDoc.customerProjectionApplied !== true && expectedCustomerId) {
          mismatches.push({
            field: "customerProjectionApplied",
            expected: true,
            actual: callDoc.customerProjectionApplied,
          });
        }
      } else {
        // When analysis failed, verify it's recorded as failed
        if (callDoc.summaryStatus !== "failed") {
          mismatches.push({
            field: "summaryStatus",
            expected: "failed",
            actual: callDoc.summaryStatus,
          });
        }

        // When analysis failed, customer projection should NOT have been applied
        if (callDoc.customerProjectionApplied !== false) {
          mismatches.push({
            field: "customerProjectionApplied",
            expected: false,
            actual: callDoc.customerProjectionApplied,
          });
        }
      }
    }

    result.verificationDetails.fieldMismatches = mismatches;

    if (mismatches.length > 0) {
      result.status = "failed";
      result.errorCode = "FIELD_MISMATCH";
    } else if (missing.length > 0 && expectedAnalysis) {
      // Missing fields only matter when we're validating against expected values
      result.status = "failed";
      result.errorCode = "MISSING_FIELDS";
    } else {
      result.persistenceVerified = true;
    }

    stage("call_field_verification", mismatches.length === 0, `Checked ${CALL_ANALYSIS_FIELDS.length} fields`);

    // ---- Stage 3: Verify Customer projection ----
    // Customer projection is only expected when analysis succeeded.
    // When analysis failed, the absence of callId from projectedCallIds is correct.
    if (expectedCustomerId) {
      const customerReadStart = Date.now();
      const customerDoc = await Customer.findOne({ customerId: expectedCustomerId }).lean();
      const customerReadDuration = Date.now() - customerReadStart;

      if (!customerDoc) {
        result.status = result.status === "failed" ? result.status : "failed";
        result.errorCode = result.errorCode || "CUSTOMER_NOT_FOUND";
        stage("customer_read_back", false, `Customer ${expectedCustomerId} not found`);
      } else {
        result.verificationDetails.customerDocumentFound = true;
        result.verificationDetails.customerDocumentFields = {
          latestCallId: customerDoc.latestCallId,
          interestStatus: customerDoc.interestStatus,
          interestScore: customerDoc.interestScore,
          followUpRequired: customerDoc.followUpRequired,
          doNotCall: customerDoc.doNotCall === true,
          projectedCallIds: customerDoc.projectedCallIds,
        };

        stage("customer_read_back", true, `Read Customer document in ${customerReadDuration}ms`);

        if (analysisSucceeded) {
          // When analysis succeeded, callId should be in projectedCallIds
          const callInProjected =
            Array.isArray(customerDoc.projectedCallIds) &&
            customerDoc.projectedCallIds.includes(callId);

          if (!callInProjected) {
            mismatches.push({
              field: "projectedCallIds",
              expected: `includes ${callId}`,
              actual: customerDoc.projectedCallIds,
            });
            result.status = "failed";
            result.errorCode = "CUSTOMER_PROJECTION_MISSING";
          } else {
            result.customerProjectionVerified = true;
          }

          stage("customer_projection_verification", callInProjected, "Call ID present in projectedCallIds");
        } else {
          // When analysis failed, callId should NOT be in projectedCallIds
          const callInProjected =
            Array.isArray(customerDoc.projectedCallIds) &&
            customerDoc.projectedCallIds.includes(callId);

          if (callInProjected) {
            mismatches.push({
              field: "projectedCallIds",
              expected: `excludes ${callId}`,
              actual: customerDoc.projectedCallIds,
            });
            result.status = "failed";
            result.errorCode = "CUSTOMER_PROJECTION_UNEXPECTED";
          } else {
            result.customerProjectionVerified = true;
          }

          stage("customer_projection_verification", !callInProjected, "Call ID correctly absent from projectedCallIds");
        }
      }
    } else {
      stage("customer_read_back", true, "No customer ID provided, skipping customer verification");
      result.customerProjectionVerified = true;
    }

    // ---- Final status ----
    if (result.status === "unknown") {
      result.status = mismatches.length === 0 ? "passed" : "failed";
    }

    result.durationMs = Date.now() - startTime;
    result.readBackDurationMs = Date.now() - callReadStart;

    return result;
  } catch (err) {
    result.status = "failed";
    result.errorCode = err.code || "VERIFICATION_ERROR";
    result.verificationDetails.stages.push({
      name: "verification_error",
      success: false,
      detail: err.message,
      timestamp: Date.now(),
    });
    result.durationMs = Date.now() - startTime;
    return result;
  }
}

// ============================================================
// Generate a structured JSON verification report
// ============================================================
function generateVerificationReport(results) {
  const report = {
    generatedAt: new Date().toISOString(),
    totalTests: results.length,
    passed: results.filter((r) => r.status === "passed").length,
    failed: results.filter((r) => r.status === "failed").length,
    persistenceVerified: results.filter((r) => r.persistenceVerified).length,
    customerProjectionVerified: results.filter((r) => r.customerProjectionVerified).length,
    results,
  };
  return report;
}

// ============================================================
// Save verification report to JSON file
// ============================================================
function saveVerificationReport(report, filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(report, null, 2));
  return report;
}

// ============================================================
// Field validation helpers
// ============================================================
function isValidAnalysis(analysis) {
  if (!analysis || typeof analysis !== "object") return false;
  if (typeof analysis.summary !== "string") return false;
  if (typeof analysis.followUpRequired !== "boolean") return false;
  return true;
}

module.exports = {
  verifyCallPersistence,
  generateVerificationReport,
  saveVerificationReport,
  isValidAnalysis,
  CALL_ANALYSIS_FIELDS,
  CUSTOMER_PROJECTION_FIELDS,
};
