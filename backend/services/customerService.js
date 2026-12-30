const Customer = require("../models/Customer");
const { randomUUID } = require("crypto");
const { normalizePhoneNumber } = require("./phoneNormalizer");

const INVALID_NAMES = new Set([
  "unknown",
  "unknown customer",
  "customer",
  "none",
  "null",
  "not known",
  "not sure",
  "don't know",
  "dont know",
  "no name",
]);

// projectedCallIds is bounded so the Customer document never grows
// indefinitely. Durable per-call duplicate protection lives on the Call
// document (summaryStatus/customerProjectionApplied), independent of this array.
const MAX_PROJECTED_CALL_IDS = 100;

// Trims projectedCallIds to the most recent MAX_PROJECTED_CALL_IDS entries so
// the Customer document stays bounded in size.
async function trimProjectedCallIds(customerId, projectedCallIds) {
  if (
    !Array.isArray(projectedCallIds) ||
    projectedCallIds.length <= MAX_PROJECTED_CALL_IDS
  ) {
    return;
  }

  const trimmed = projectedCallIds.slice(-MAX_PROJECTED_CALL_IDS);

  await Customer.updateOne(
    { customerId },
    { $set: { projectedCallIds: trimmed } },
  );
}

function getValidCustomerName(name) {
  if (typeof name !== "string") {
    return null;
  }

  const cleanName = name.trim();

  if (!cleanName) {
    return null;
  }

  if (INVALID_NAMES.has(cleanName.toLowerCase())) {
    return null;
  }

  return cleanName;
}

// Helper: get last 6 digits of phone for callerId display
function getCallerId(phoneNumber) {
  if (!phoneNumber || typeof phoneNumber !== "string") {
    return null;
  }
  const digits = phoneNumber.replace(/\D/g, "");
  return digits.length >= 6 ? digits.slice(-6) : digits;
}

// Helper: find latest call by timestamp
function getLatestCall(calls) {
  if (!calls || calls.length === 0) {
    return null;
  }
  const getCallTime = (call) => {
    const value = call.startedAt || call.createdAt || call.endedAt;
    if (!value) return 0;
    const timestamp = new Date(value).getTime();
    return Number.isNaN(timestamp) ? 0 : timestamp;
  };
  return [...calls].sort((a, b) => getCallTime(b) - getCallTime(a))[0];
}

function normalizeCustomerPhoneNumber(phoneNumber) {
  return normalizePhoneNumber(phoneNumber);
}

function generateCustomerId() {
  return `CUS_${randomUUID()}`;
}

// ============================================================
// Returns recent customers with call statistics.
// ============================================================

async function listCustomers(limit = 50) {
  const customers = await Customer.find({})
    .sort({ updatedAt: -1 })
    .limit(limit)
    .lean();

  if (customers.length === 0) {
    return [];
  }

  const customerIds = customers
    .map((customer) => customer.customerId)
    .filter(Boolean);

  const Call = require("../models/Call");

  const calls = await Call.find({
    customerId: {
      $in: customerIds,
    },
  }).lean();

  // Group calls by customerId.
  const callsByCustomer = {};

  for (const call of calls) {
    if (!call.customerId) {
      continue;
    }

    if (!callsByCustomer[call.customerId]) {
      callsByCustomer[call.customerId] = [];
    }

    callsByCustomer[call.customerId].push(call);
  }

  return customers.map((customer) => {
    const customerCalls =
      callsByCustomer[customer.customerId] || [];

    /*
     * Always determine the latest call from the actual
     * call timestamps.
     *
     * Prefer startedAt, then createdAt, then endedAt.
     */
    const getCallTime = (call) => {
      const value =
        call.startedAt ||
        call.createdAt ||
        call.endedAt;

      if (!value) {
        return 0;
      }

      const timestamp =
        new Date(value).getTime();

      return Number.isNaN(timestamp)
        ? 0
        : timestamp;
    };

    const sortedCalls = [...customerCalls].sort(
      (a, b) =>
        getCallTime(b) -
        getCallTime(a),
    );

    const latestCall =
      sortedCalls[0] || null;

    const inboundCalls =
      customerCalls.filter(
        (call) =>
          call.direction === "inbound",
      ).length;

    const outboundCalls =
      customerCalls.filter(
        (call) =>
          call.direction === "outbound",
      ).length;

    return {
      ...customer,

      callStats: {
        totalCalls:
          customerCalls.length,

        inboundCalls,

        outboundCalls,
      },

      latestCallDirection:
        latestCall?.direction ||
        null,

      latestCallStatus:
        latestCall?.status ||
        null,

      latestCallAt:
        latestCall?.startedAt ||
        latestCall?.createdAt ||
        customer.latestCallAt ||
        null,
    };
  });
}

// ============================================================
// Finds a Customer by internal ID.
// ============================================================
async function getCustomerById(customerId) {
  if (!customerId) {
    return null;
  }

  return await Customer.findOne({ customerId }).lean();
}

// ============================================================
// Creates a Customer document.
// ============================================================
async function createCustomer({
  name = null,
  phoneNumber = null,
  source = "crm",
}) {
  const customerId = generateCustomerId();

  const customer = await Customer.create({
    customerId,
    name: getValidCustomerName(name),
    phoneNumber: normalizeCustomerPhoneNumber(phoneNumber),
    source,
  });

  return customer.toObject();
}

// ============================================================
// Finds or creates a Customer by phone number.
// ============================================================
async function findOrCreateCustomerByPhoneNumber({
  phoneNumber,
  name = null,
  source = "call",
}) {
  const normalizedPhone =
    normalizeCustomerPhoneNumber(phoneNumber);

  if (!normalizedPhone) {
    throw new Error("Invalid phone number");
  }

  // Extract base 10-digit number from normalized phone (remove +91 prefix if present)
  const baseNumber = normalizedPhone.startsWith("+91")
    ? normalizedPhone.slice(3)
    : normalizedPhone;

  const possibleNumbers = [
    `+91${baseNumber}`,
    `91${baseNumber}`,
    `0${baseNumber}`,
    baseNumber,
  ];

  let customer = await Customer.findOne({
    phoneNumber: { $in: possibleNumbers },
  });

  if (customer) {
    return {
      customer: customer.toObject(),
      created: false,
    };
  }

  customer = await Customer.create({
    customerId: generateCustomerId(),
    name: getValidCustomerName(name),
    phoneNumber: `+91${baseNumber}`,
    source,
  });

  return {
    customer: customer.toObject(),
    created: true,
  };
}

// ============================================================
// Finds or creates a Customer by name.
// ============================================================
async function findOrCreateCustomerByName({
  name,
  phoneNumber = null,
  source = "crm",
}) {
  const validName =
    getValidCustomerName(name);

  if (!validName) {
    throw new Error("Invalid name");
  }

  let customer =
    await Customer.findOne({
      name: validName,
    });

  if (customer) {
    return {
      customer: customer.toObject(),
      created: false,
    };
  }

  customer = await Customer.create({
    customerId: generateCustomerId(),
    name: validName,
    phoneNumber:
      normalizeCustomerPhoneNumber(phoneNumber),
    source,
  });

  return {
    customer: customer.toObject(),
    created: true,
  };
}

// ============================================================
// Finds a Customer by normalized phone number.
// ============================================================
async function getCustomerByPhoneNumber(phoneNumber) {
  const normalizedPhone =
    normalizeCustomerPhoneNumber(phoneNumber);

  if (!normalizedPhone) {
    return null;
  }

  // Extract base 10-digit number from normalized phone (remove +91 prefix if present)
  const baseNumber = normalizedPhone.startsWith("+91")
    ? normalizedPhone.slice(3)
    : normalizedPhone;

  const possibleNumbers = [
    `+91${baseNumber}`,
    `91${baseNumber}`,
    `0${baseNumber}`,
    baseNumber,
  ];

  return await Customer.findOne({
    phoneNumber: { $in: possibleNumbers },
  }).lean();
}

// ============================================================
// Updates Customer.conversationSummary.
// ============================================================
async function updateCustomerSummary(
  customerId,
  summary
) {
  if (!customerId) {
    return null;
  }

  return await Customer.findOneAndUpdate(
    { customerId },
    { conversationSummary: summary },
    {
      returnDocument: "after",
    }
  ).lean();
}

// ============================================================
// Updates the customer name after validation.
// ============================================================
async function updateCustomerName(
  customerId,
  name
) {
  if (!customerId) {
    return null;
  }

  const validName =
    getValidCustomerName(name);

  if (!validName) {
    return null;
  }

  return await Customer.findOneAndUpdate(
    { customerId },
    { name: validName },
    {
      returnDocument: "after",
    }
  ).lean();
}

// ============================================================
// Updates the final customer state after a completed call.
// Uses conditional update on latestCallAt to prevent older calls
// from overwriting newer customer memory.
// ============================================================
async function updateCustomerAfterCall(
  customerId,
  analysis,
  callData,
  conversationSummary,
  conversationRate
) {
  if (!customerId) {
    return null;
  }

  const callId = callData?.callId || null;

  const explicitlyNotInterested =
    analysis?.interestStatus ===
      "not_interested" ||
    analysis?.callOutcome ===
      "not_interested";

  const incomingCallEndedAt =
    callData?.endedAt ||
    new Date();

  // Determine if this is an incoming or outgoing call
  const isIncoming = callData?.direction === "inbound";
  const isOutbound = callData?.direction === "outbound";

  // Read the existing customer's interestScore for cumulative blending.
  const existingCustomerForScore =
    await Customer.findOne(
      { customerId },
      { interestScore: 1 },
    ).lean();
  const prevInterestScore =
    existingCustomerForScore &&
    typeof existingCustomerForScore.interestScore === "number"
      ? existingCustomerForScore.interestScore
      : null;

  const callOutcome =
    analysis?.callOutcome ||
    callData?.callOutcome ||
    null;

  // Compute the cumulative interestScore (bounded 0-100).
  // - Explicit not_interested can set interestScore to zero.
  // - no_response must never reduce existing interestScore.
  // - Otherwise, blend toward the current call's interest level.
  let newInterestScore = null;

  if (explicitlyNotInterested) {
    newInterestScore = 0;
  } else if (callOutcome === "no_response") {
    // no_response must never reduce existing interestScore.
    newInterestScore = prevInterestScore;
  } else {
    // Cumulative blend toward the current call's interest level.
    // Interest only accumulates upward on positive/neutral calls; it is
    // never reduced here (only explicit not_interested resets to zero,
    // and no_response leaves it unchanged).
    const callScore = analysis?.interestScore ?? null;
    const base = prevInterestScore ?? 50;

    if (callScore != null && callScore > base) {
      newInterestScore = Math.min(
        100,
        Math.round(base + (callScore - base) * 0.4),
      );
    } else {
      newInterestScore = base;
    }

    newInterestScore = Math.min(100, Math.max(0, newInterestScore));
  }

  const setUpdates = {
    latestCallId:
      callData?.callId || null,

    latestCallAt:
      incomingCallEndedAt,

    conversationSummary,

    conversationRate:
      explicitlyNotInterested
        ? 0
        : conversationRate,

    interestStatus:
      explicitlyNotInterested
        ? "not_interested"
        : analysis?.interestStatus ||
          "uncertain",

    // Cumulative customer interest score (0-100), never reduced by no_response.
    interestScore: newInterestScore,

    doNotCall:
      explicitlyNotInterested
        ? true
        : undefined,

    followUpRequired:
      explicitlyNotInterested
        ? false
        : analysis?.followUpRequired ||
          false,

    followUpDate:
      explicitlyNotInterested
        ? null
        : callData?.followUpDate ||
          null,

    followUpAt:
      explicitlyNotInterested
        ? null
        : callData?.followUpAt ||
          null,

    callbackReason:
      explicitlyNotInterested
        ? null
        : analysis?.callbackReason ||
          null,

    nextAction:
      explicitlyNotInterested
        ? null
        : analysis?.nextAction || null,
  };

  // Only update name if provided and valid.
  if (analysis?.customerName) {
    const validName =
      getValidCustomerName(
        analysis.customerName
      );

    if (validName) {
      setUpdates.name = validName;
    }
  }

  // Remove undefined fields.
  Object.keys(setUpdates).forEach(
    (key) => {
      if (
        setUpdates[key] === undefined
      ) {
        delete setUpdates[key];
      }
    }
  );

  // Prepare the update with both $set and $inc.
  // $addToSet records this callId in projectedCallIds so the customer's
  // counters are incremented exactly once per call (idempotent projection).
  const updateDoc = {
    $set: setUpdates,
    $inc: {
      totalCalls: 1,
      totalIncomingCalls: isIncoming ? 1 : 0,
      totalOutgoingCalls: isOutbound ? 1 : 0,
    },
  };

  if (callId) {
    updateDoc.$addToSet = {
      projectedCallIds: callId,
    };
  }

  // Conditional update: only apply if this call is not older than the
  // customer's latest recorded call. This prevents an older call's
  // finalization from overwriting newer customer memory.
  // Idempotency (exactly-once per callId) is enforced by the Call document
  // (summaryStatus/customerProjectionApplied) and the idempotency ledger in
  // callFinalizer, not by projectedCallIds membership (which is bounded).
  const filter = {
    customerId,
    $or: [
      // Matches both missing and null latestCallAt (first-ever call).
      { latestCallAt: null },
      // This call is not older than the customer's latest recorded call.
      { latestCallAt: { $lte: incomingCallEndedAt } },
    ],
  };

  const result = await Customer.findOneAndUpdate(
    filter,
    updateDoc,
    {
      returnDocument: "after",
    }
  ).lean();

  if (result) {
    // Counters applied exactly once for this callId.
    // Keep projectedCallIds bounded so the Customer document never grows
    // indefinitely.
    await trimProjectedCallIds(customerId, result.projectedCallIds);

    return result;
  }

  // No document matched. Determine whether this call was already applied
  // (idempotent skip) or whether a newer call owns the customer memory.
  const customer = await Customer.findOne({ customerId }).lean();

  if (!customer) {
    throw new Error(
      `updateCustomerAfterCall: customer not found: ${customerId}`,
    );
  }

  if (
    callId &&
    Array.isArray(customer.projectedCallIds) &&
    customer.projectedCallIds.includes(callId)
  ) {
    // Counters for this callId were already applied. Idempotent skip:
    // return the current customer document (truthy) so the caller treats
    // this as a successful, non-duplicate application.
    return customer;
  }

  if (
    customer.latestCallAt &&
    new Date(customer.latestCallAt).getTime() >
      incomingCallEndedAt.getTime()
  ) {
    // A newer call already owns the customer memory. Do not overwrite.
    return null;
  }

  // Transient mismatch - retry a bounded number of times.
  let retries = 0;
  const maxRetries = 3;

  while (retries < maxRetries) {
    retries++;

    await new Promise((resolve) =>
      setTimeout(resolve, 50),
    );

    const retryResult = await Customer.findOneAndUpdate(
      filter,
      updateDoc,
      {
        returnDocument: "after",
      }
    ).lean();

    if (retryResult) {
      await trimProjectedCallIds(
        customerId,
        retryResult.projectedCallIds,
      );

      return retryResult;
    }

    const latest = await Customer.findOne({ customerId }).lean();

    if (
      latest &&
      callId &&
      Array.isArray(latest.projectedCallIds) &&
      latest.projectedCallIds.includes(callId)
    ) {
      return latest;
    }

    if (
      latest &&
      latest.latestCallAt &&
      new Date(latest.latestCallAt).getTime() >
        incomingCallEndedAt.getTime()
    ) {
      return null;
    }
  }

  throw new Error(
    `updateCustomerAfterCall: could not apply customer update for call ${callId} after ${maxRetries} retries`,
  );
}

// ============================================================
// CRM: Customers list with latest-call derived fields
// ============================================================
async function getCustomersForCRM({ limit = 50, page = 1 } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  const safePage = Math.max(1, Number(page) || 1);
  const skip = (safePage - 1) * safeLimit;

  const customers = await Customer.find({})
    .sort({ updatedAt: -1 })
    .skip(skip)
    .limit(safeLimit)
    .lean();

  if (customers.length === 0) {
    return { customers: [], pagination: { page: safePage, limit: safeLimit, total: 0, totalPages: 0 } };
  }

  const customerIds = customers
    .map((customer) => customer.customerId)
    .filter(Boolean);

  const Call = require("../models/Call");

  const calls = await Call.find({
    customerId: { $in: customerIds },
  }).lean();

  // Group calls by customerId
  const callsByCustomer = {};
  for (const call of calls) {
    if (!call.customerId) continue;
    if (!callsByCustomer[call.customerId]) callsByCustomer[call.customerId] = [];
    callsByCustomer[call.customerId].push(call);
  }

  // Get total count for pagination
  const total = await Customer.countDocuments({});

  const crmCustomers = customers.map((customer) => {
    const customerCalls = callsByCustomer[customer.customerId] || [];
    const latestCall = getLatestCall(customerCalls);
    const inboundCalls = customerCalls.filter((c) => c.direction === "inbound").length;
    const outboundCalls = customerCalls.filter((c) => c.direction === "outbound").length;
    const totalCalls = customerCalls.length;

    // Derive CRM fields from latest call
    const direction = latestCall?.direction || null;
    const status = latestCall?.status || null;
    const interest = latestCall?.interestStatus || null;
    const followUpRequired = latestCall?.followUpRequired === true;
    const followUp = followUpRequired ? latestCall?.followUpAt || null : null;
    const lastCalled = latestCall?.startedAt || latestCall?.createdAt || customer.latestCallAt || null;
    const callerId = getCallerId(customer.phoneNumber);

    return {
      customerId: customer.customerId,
      name: customer.name,
      callerId,
      phone: customer.phoneNumber,
      direction,
      status,
      interest,
      interestScore: customer.interestScore ?? null,
      followUp,
      lastCalled,
      calls: totalCalls,
      totalCalls,
      totalIncomingCalls: customer.totalIncomingCalls ?? 0,
      totalOutgoingCalls: customer.totalOutgoingCalls ?? 0,
      action: customer.customerId,
      // Additional useful fields
      inboundCalls,
      outboundCalls,
      doNotCall: customer.doNotCall === true,
    };
  });

  return {
    customers: crmCustomers,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
    },
  };
}

// ============================================================
// CRM: Follow-ups list (customers whose latest call requires follow-up)
// ============================================================
// Uses aggregation to correctly find customers whose LATEST call
// has followUpRequired === true, with accurate pagination.

async function getFollowUpCustomers({ limit = 50, page = 1 } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  const safePage = Math.max(1, Number(page) || 1);
  const skip = (safePage - 1) * safeLimit;

  const Call = require("../models/Call");

  // Step 1: Find the latest call per customer (by startedAt/createdAt/endedAt)
  // Step 2: Filter to only those with followUpRequired === true
  // Step 3: Join with Customer collection
  // Step 4: Count total matches for accurate pagination
  // Step 5: Apply skip/limit and return

  const pipeline = [
    // Sort calls by customerId and timestamp (newest first)
    {
      $sort: {
        customerId: 1,
        startedAt: -1,
        createdAt: -1,
        endedAt: -1,
      },
    },
    // Group by customerId, take the first (latest) call
    {
      $group: {
        _id: "$customerId",
        latestCall: { $first: "$$ROOT" },
      },
    },
    // Filter to only those with followUpRequired === true
    {
      $match: {
        "latestCall.followUpRequired": true,
      },
    },
    // Join with Customer collection
    {
      $lookup: {
        from: "customers",
        localField: "_id",
        foreignField: "customerId",
        as: "customer",
      },
    },
    // Unwind customer (should be exactly 1)
    { $unwind: "$customer" },
    // Sort by followUpAt ascending (earliest first), nulls last
    {
      $sort: {
        "latestCall.followUpAt": 1,
      },
    },
  ];

  // Get total count (run pipeline without skip/limit)
  const countPipeline = [...pipeline, { $count: "total" }];
  const countResult = await Call.aggregate(countPipeline).exec();
  const total = countResult.length > 0 ? countResult[0].total : 0;

  // Apply pagination
  const dataPipeline = [
    ...pipeline,
    { $skip: skip },
    { $limit: safeLimit },
    // Project only needed fields
    {
      $project: {
        _id: 0,
        customerId: "$customer.customerId",
        name: "$customer.name",
        phone: "$customer.phoneNumber",
        followUpAt: "$latestCall.followUpAt",
        followUpDate: "$latestCall.followUpDate",
        latestCall: {
          callId: "$latestCall.callId",
          direction: "$latestCall.direction",
          status: "$latestCall.status",
          interestStatus: "$latestCall.interestStatus",
          callOutcome: "$latestCall.callOutcome",
          summary: "$latestCall.summary",
          callbackStatus: "$latestCall.callbackStatus",
          nextAction: "$latestCall.nextAction",
        },
        nextAction: "$latestCall.nextAction",
      },
    },
  ];

  const followUps = await Call.aggregate(dataPipeline).exec();

  // Convert followUpAt nulls to null (already correct from MongoDB)
  // The aggregation already returns proper null values

  return {
    followUps,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
    },
  };
}

// ============================================================
// CRM: Customer details with full call history
// ============================================================
async function getCustomerDetailsForCRM(customerId) {
  if (!customerId) return null;

  const customer = await Customer.findOne({ customerId }).lean();
  if (!customer) return null;

  const Call = require("../models/Call");
  
  // Get all calls for this customer (uses existing phone fallback for legacy)
  const calls = await Call.find({ customerId: customer.customerId })
    .sort({ createdAt: -1 })
    .lean();

  // If no calls by customerId, try phone fallback (legacy)
  let allCalls = calls;
  if (calls.length === 0 && customer.phoneNumber) {
    const legacyCalls = await Call.find({ phoneNumber: customer.phoneNumber })
      .sort({ createdAt: -1 })
      .lean();
    allCalls = legacyCalls;
  }

  const latestCall = getLatestCall(allCalls);
  
  const inboundCalls = allCalls.filter((c) => c.direction === "inbound").length;
  const outboundCalls = allCalls.filter((c) => c.direction === "outbound").length;
  const totalCalls = allCalls.length;

  // Follow-up info from latest call only
  let followUp = null;
  if (latestCall?.followUpRequired === true) {
    followUp = {
      required: true,
      followUpAt: latestCall.followUpAt || null,
      followUpDate: latestCall.followUpDate || null,
      callbackReason: latestCall.callbackReason || null,
      nextAction: latestCall.nextAction || null,
    };
  }

  // Latest call details
  let latestCallDetails = null;
  if (latestCall) {
    latestCallDetails = {
      callId: latestCall.callId,
      direction: latestCall.direction,
      status: latestCall.status,
      interestStatus: latestCall.interestStatus,
      callOutcome: latestCall.callOutcome,
      summary: latestCall.summary,
      durationSeconds: latestCall.durationSeconds || 0,
      startedAt: latestCall.startedAt,
      endedAt: latestCall.endedAt,
      followUpRequired: latestCall.followUpRequired,
      followUpAt: latestCall.followUpAt,
      callbackStatus: latestCall.callbackStatus,
      nextAction: latestCall.nextAction,
    };
  }

  // Call history - all calls newest first
  const callHistory = allCalls.map((call) => ({
    callId: call.callId,
    direction: call.direction,
    status: call.status,
    interestStatus: call.interestStatus,
    callOutcome: call.callOutcome,
    summary: call.summary,
    durationSeconds: call.durationSeconds || 0,
    startedAt: call.startedAt,
    endedAt: call.endedAt,
    followUpRequired: call.followUpRequired,
    followUpAt: call.followUpAt,
    callbackStatus: call.callbackStatus,
    nextAction: call.nextAction,
  }));

  return {
    customer: {
      customerId: customer.customerId,
      name: customer.name,
      phoneNumber: customer.phoneNumber,
      interestStatus: customer.interestStatus,
      interestScore: customer.interestScore ?? null,
      conversationSummary: customer.conversationSummary,
      conversationRate: customer.conversationRate,
      totalCalls,
      totalIncomingCalls: customer.totalIncomingCalls ?? 0,
      totalOutgoingCalls: customer.totalOutgoingCalls ?? 0,
      inboundCalls,
      outboundCalls,
      doNotCall: customer.doNotCall,
    },
    followUp,
    latestCall: latestCallDetails,
    callHistory,
  };
}

// Appends a single call summary to the Customer's embedded recentCalls history
// and atomically trims it to the latest 20 entries. Full Call records remain in
// the Call collection and are never deleted.
async function appendRecentCall(customerId, entry) {
  if (!customerId) {
    return;
  }

  await Customer.updateOne(
    { customerId },
    {
      $push: {
        recentCalls: {
          $each: [entry],
          $slice: -20,
        },
      },
    },
  );
}

module.exports = {
  getValidCustomerName,
  normalizeCustomerPhoneNumber,
  createCustomer,
  findOrCreateCustomerByPhoneNumber,
  findOrCreateCustomerByName,
  getCustomerById,
  getCustomerByPhoneNumber,
  updateCustomerSummary,
  updateCustomerName,
  updateCustomerAfterCall,
  appendRecentCall,
  listCustomers,
  // CRM exports
  getCustomersForCRM,
  getFollowUpCustomers,
  getCustomerDetailsForCRM,
  getCallerId,
  getLatestCall,
};