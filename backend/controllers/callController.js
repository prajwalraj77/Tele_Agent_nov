// ============================================================
// CALL CONTROLLER
// ============================================================
// Handles API requests related to phone calls.
// ============================================================

const { randomUUID } = require("crypto");

// Gets customer details and conversation context.
const {
  getCustomerContext,
} = require("../services/customer/customerContext");

// Starts an outbound phone call.
const {
  initiateExotelFlowCall,
} = require("../transports/exotel/exotelCallService");

// Handles Call MongoDB records.
const {
  createCall,
  updateCall,
  listPendingFollowUps,
  listRecentCalls,
  listCallsPaginated,
} = require("../services/callService");

// Bulk call service (embedded phoneNumbers architecture)
const {
  parseAndNormalizeNumbers,
  createBulkCall,
  getBulkCall,
  listBulkCallsPaginated,
  startBulkCallCampaign,
} = require("../services/bulkCall/bulkCallService");

// Bulk call processor (sequential campaign engine)
const {
  getActiveBulkStatus,
  pauseBulkCall,
  resumeBulkCall,
  cancelBulkCall,
  waitForCallCompletion,
  processBulkCall,
} = require("../services/call/bulkCallProcessor");

const {
  getCallsByBulkId,
} = require("../services/callService");

// Initiates an outbound call.
async function initiateCall(req, res) {
  let call = null;

  try {
    const { phoneNumber } =
      req.body;

    if (!phoneNumber) {
      return res.status(400).json({
        success: false,
        message:
          "Phone number is required",
      });
    }

    const customerContext =
      await getCustomerContext(
        phoneNumber,
      );

    console.log(
      "Call customer exists:",
      customerContext.customerExists,
    );

    if (customerContext.doNotCall) {
      return res.status(409).json({
        success: false,
        code: "DO_NOT_CALL",
        message:
          "This customer is marked as Do Not Call because they previously indicated they are not interested.",
      });
    }

    const callId =
      `CALL_${randomUUID()}`;

    call = await createCall({
      callId,

      customerId:
        customerContext.customerId,

      phoneNumber:
        customerContext.phoneNumber ||
        phoneNumber,

      direction:
        "outbound",

      source:
        "single",

      status:
        "created",

      startedAt:
        new Date(),

      summary:
        null,

      language:
        null,

      interestStatus:
        null,

      followUpRequired:
        false,

      followUpDate:
        null,

      followUpAt:
        null,

      callbackStatus:
        null,

      callbackReason:
        null,

      nextAction:
        null,

      summaryStatus:
        "pending",
    });

    console.log(
      "Call record created:",
      call.callId,
    );

    const result =
      await initiateExotelFlowCall({
        phoneNumber,

        callId:
          call.callId,

        customerId:
          customerContext.customerId,

        customerName:
          customerContext.customerName,

        firstName:
          customerContext.firstName,

        previousSummary:
          customerContext.previousSummary,

        customerExists:
          customerContext.customerExists,
      });

    const updatedCall =
      await updateCall(
        call.callId,
        {
          externalCallSid:
            result.callSid,

          status:
            "initiated",
        },
      );

    console.log(
      "Call updated with Exotel SID:",
      result.callSid,
    );

    return res.json({
      success: true,

      callId:
        updatedCall.callId,

      callSid:
        result.callSid,

      customer: {
        customerId:
          customerContext.customerId,

        name:
          customerContext.customerName,

        phoneNumber:
          customerContext.phoneNumber ||
          phoneNumber,

        latestSummary:
          customerContext.previousSummary,

        conversationSummary:
          customerContext.previousSummary,

        interestStatus:
          customerContext.interestStatus,

        doNotCall:
          customerContext.doNotCall,
      },

      customerExists:
        customerContext.customerExists,

      message:
        customerContext.customerExists
          ? "Call initiated for existing customer."
          : "Call initiated for new customer.",
    });
  } catch (error) {
    // Explicitly handle DO_NOT_CALL errors from the outbound service
    if (error?.code === "DO_NOT_CALL") {
      console.warn(
        "Outbound call blocked - DO_NOT_CALL:",
        error.customerPhoneNumber || "unknown"
      );

      return res.status(409).json({
        success: false,
        code: "DO_NOT_CALL",
        message:
          "Outbound calling is restricted for this customer because they previously indicated they are not interested.",
      });
    }

    console.error(
      "Exotel outbound call failed:",
      error.response?.data ||
        error.message,
    );

    if (call?.callId) {
      await updateCall(
        call.callId,
        {
          status:
            "failed",

          endedAt:
            new Date(),

          summaryStatus:
            "failed",
        },
      ).catch((updateError) => {
        console.error(
          "Failed to mark call as failed:",
          updateError,
        );
      });
    }

    return res.status(500).json({
      success: false,

      message:
        "Failed to initiate Exotel call",

      error:
        error.response?.data ||
        error.message,
    });
  }
}

// Initiates a bulk call campaign
async function initiateBulkCall(req, res) {
  try {
    const { name, phoneNumbers, config } = req.body;

    if (!phoneNumbers || typeof phoneNumbers !== "string") {
      return res.status(400).json({
        success: false,
        message: "Phone numbers are required (paste multiple numbers separated by newlines, commas, or semicolons)",
      });
    }

    const { numbers, errors } = parseAndNormalizeNumbers(phoneNumbers);

    if (numbers.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid phone numbers found",
        errors,
      });
    }

    const bulkCall = await createBulkCall({
      name: name || "Bulk Dial Campaign",
      phoneNumbers: numbers,
      config,
    });

    return res.json({
      success: true,
      bulkId: bulkCall.bulkId,
      status: "created",
      totalNumbers: bulkCall.totalNumbers,
      validNumbers: numbers.length,
      errors: errors.length > 0 ? errors : undefined,
      message: `Bulk campaign created with ${numbers.length} number(s). Call POST /api/call/bulk/${bulkCall.bulkId}/start to begin sequential calling.`,
    });
  } catch (error) {
    console.error("Bulk call initiation failed:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to initiate bulk call",
      error: error.message,
    });
  }
}

// Get bulk call status
async function getBulkCallStatus(req, res) {
  try {
    const { bulkId } = req.params;

    const bulkCall = await getBulkCall(bulkId);
    if (!bulkCall) {
      return res.status(404).json({
        success: false,
        message: "Bulk call not found",
      });
    }

    const activeStatus = getActiveBulkStatus(bulkId);

    return res.json({
      success: true,
      bulkCall: {
        ...bulkCall,
        active: activeStatus,
      },
    });
  } catch (error) {
    console.error("Failed to get bulk call status:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// List all bulk calls
async function listBulkCallsHandler(req, res) {
  try {
    const requestedLimit = Number(req.query.limit);
    const requestedPage = Number(req.query.page);

    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 50;
    const page =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const result = await listBulkCallsPaginated({ limit, page });

    return res.json({
      success: true,
      bulkCalls: result.bulkCalls,
      pagination: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    console.error("Failed to list bulk calls:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Pause bulk call
async function pauseBulkCallHandler(req, res) {
  try {
    const { bulkId } = req.params;
    const paused = pauseBulkCall(bulkId);

    if (!paused) {
      // Check if campaign exists in MongoDB to distinguish "never started" from "completed"
      const bulkCall = await getBulkCall(bulkId);
      if (bulkCall && bulkCall.status === "running") {
        // MongoDB says running but no active processor — stale state
        return res.status(409).json({
          success: false,
          message: "Campaign marked running but no active processor. It may have completed or crashed.",
          code: "STALE_CAMPAIGN_STATE",
        });
      }
      return res.status(404).json({
        success: false,
        message: "Bulk call not found or not running",
      });
    }

    return res.json({
      success: true,
      message: "Bulk call paused",
    });
  } catch (error) {
    console.error("Failed to pause bulk call:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Resume bulk call
async function resumeBulkCallHandler(req, res) {
  try {
    const { bulkId } = req.params;
    const resumed = resumeBulkCall(bulkId);

    if (!resumed) {
      const bulkCall = await getBulkCall(bulkId);
      if (bulkCall && bulkCall.status === "running") {
        return res.status(409).json({
          success: false,
          message: "Campaign marked running but no active processor. It may have completed or crashed.",
          code: "STALE_CAMPAIGN_STATE",
        });
      }
      return res.status(404).json({
        success: false,
        message: "Bulk call not found or not running",
      });
    }

    return res.json({
      success: true,
      message: "Bulk call resumed",
    });
  } catch (error) {
    console.error("Failed to resume bulk call:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Cancel bulk call
async function cancelBulkCallHandler(req, res) {
  try {
    const { bulkId } = req.params;
    const cancelled = await cancelBulkCall(bulkId);

    if (!cancelled) {
      const bulkCall = await getBulkCall(bulkId);
      if (bulkCall && bulkCall.status === "running") {
        return res.status(409).json({
          success: false,
          message: "Campaign marked running but no active processor. It may have completed or crashed.",
          code: "STALE_CAMPAIGN_STATE",
        });
      }
      return res.status(404).json({
        success: false,
        message: "Bulk call not found or not running",
      });
    }

    return res.json({
      success: true,
      message: "Bulk call cancelled",
    });
  } catch (error) {
    console.error("Failed to cancel bulk call:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Start bulk call campaign (explicit start after creation)
async function startBulkCallHandler(req, res) {
  try {
    const { bulkId } = req.params;

    // Atomically transition status from "created" to "running".
    // MongoDB guarantees only one request can match { status: "created" },
    // so duplicate concurrent start requests cannot both succeed.
    const started = await startBulkCallCampaign(bulkId);

    if (!started) {
      const bulkCall = await getBulkCall(bulkId);
      if (!bulkCall) {
        return res.status(404).json({
          success: false,
          message: "Bulk campaign not found",
        });
      }

      return res.status(409).json({
        success: false,
        message: `Campaign cannot be started. Current status: ${bulkCall.status}`,
      });
    }

    // Start the sequential processor in the background.
    // processBulkCall acquires an in-memory execution lock (activeBulkProcessors),
    // so even if the atomic transition somehow passed twice, only one processor runs.
    processBulkCall(bulkId).catch((error) => {
      console.error(`Background bulk campaign ${bulkId} failed:`, error);
    });

    return res.json({
      success: true,
      bulkId,
      status: "running",
      message: "Bulk campaign started sequentially.",
    });
  } catch (error) {
    console.error("Failed to start bulk call:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Get calls for a bulk campaign
async function getBulkCallCalls(req, res) {
  try {
    const { bulkId } = req.params;
    const calls = await getCallsByBulkId(bulkId);

    return res.json({
      success: true,
      calls,
    });
  } catch (error) {
    console.error("Failed to get bulk call calls:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Returns recent calls.
// Supports pagination via ?page and ?limit query params.
// Backward compatible: omitting page/limit returns the first page (default limit 50).
async function getCalls(req, res) {
  try {
    const requestedLimit = Number(req.query.limit);
    const requestedPage = Number(req.query.page);

    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 50;
    const page =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const result = await listCallsPaginated({ limit, page });

    return res.json({
      success: true,
      calls: result.calls,
      pagination: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    });
  } catch (error) {
    console.error(
      "Failed to list calls:",
      error,
    );

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Returns pending follow-ups.
async function getPendingFollowUps(
  req,
  res,
) {
  try {
    const limit =
      Number(req.query.limit) ||
      50;

    const calls =
      await listPendingFollowUps(limit);

    return res.json({
      success: true,
      followUps: calls,
    });
  } catch (error) {
    console.error(
      "Failed to list pending follow-ups:",
      error,
    );

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

// Returns dashboard statistics computed directly from MongoDB.
// Uses countDocuments and aggregation pipelines to avoid loading all
// documents into application memory.
// Statuses are mutually exclusive: completed is terminal, answered is a
// transient telephony state that did not reach completion, failed is a
// technical failure (not counted as missed), no_answer is unanswered.
// "missed" counts only calls that rang but were not answered (no_answer).
async function getDashboardStats(req, res) {
  try {
    const Call = require("../models/Call");
    const Customer = require("../models/Customer");
    const BulkCall = require("../models/BulkCall");

    const [
      totalCalls,
      completedCalls,
      failedCalls,
      answeredCalls,
      noAnswerCalls,
      inboundCalls,
      outboundCalls,
      totalCustomers,
      interestedCustomers,
      notInterestedCustomers,
      activeCampaigns,
      completedCampaigns,
    ] = await Promise.all([
      Call.countDocuments({}),
      Call.countDocuments({ status: "completed" }),
      Call.countDocuments({ status: "failed" }),
      Call.countDocuments({ status: { $in: ["answered", "completed"] } }),
      Call.countDocuments({ status: "no_answer" }),
      Call.countDocuments({ direction: "inbound" }),
      Call.countDocuments({ direction: "outbound" }),
      Customer.countDocuments({}),
      Customer.countDocuments({ interestScore: { $gt: 50 } }),
      Customer.countDocuments({ $or: [{ interestScore: 0 }, { interestStatus: "not_interested" }] }),
      BulkCall.countDocuments({ status: "running" }),
      BulkCall.countDocuments({ status: "completed" }),
    ]);

    // Missed = calls that rang but were not answered.
    // Technical failures (failed) are NOT counted as missed per business
    // definition: failed means the call could not be initiated/connected,
    // while no_answer means it rang but no one picked up.
    const missedCalls = noAnswerCalls;

    return res.json({
      success: true,
      stats: {
        totalCalls,
        completedCalls,
        failedCalls,
        answeredCalls,
        missedCalls,
        inboundCalls,
        outboundCalls,
        totalCustomers,
        interestedCustomers,
        notInterestedCustomers,
        activeCampaigns,
        completedCampaigns,
      },
    });
  } catch (error) {
    console.error("Failed to get dashboard stats:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

module.exports = {
  initiateCall,
  initiateBulkCall,
  startBulkCallHandler,
  getBulkCallStatus,
  listBulkCalls: listBulkCallsHandler,
  pauseBulkCall: pauseBulkCallHandler,
  resumeBulkCall: resumeBulkCallHandler,
  cancelBulkCall: cancelBulkCallHandler,
  getBulkCallCalls,
  getCalls,
  getPendingFollowUps,
  getDashboardStats,
  waitForCallCompletion,
};
