// ============================================================
// BULK CALL SERVICE
// ============================================================
// CRUD for BulkCall campaigns using the embedded
// phoneNumbers[] architecture (no separate Recipient/Attempt models).
// ============================================================

const { randomUUID } = require("crypto");
const BulkCall = require("../../models/BulkCall");
const { normalizeAndDedup } = require("./bulkCallNormalizer");

const mongoose = require("mongoose");

// Retry wrapper for MongoDB operations that may fail with
// MongoNotConnectedError due to transient connection drops.
async function retryMongoOp(op, maxRetries = 3, delayMs = 1000) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await op();
    } catch (error) {
      lastError = error;
      const isConnectionError =
        error.name === "MongoNotConnectedError" ||
        error.message.includes("Client must be connected") ||
        error.message.includes("connection") ||
        error.message.includes("socket");
      if (!isConnectionError || attempt === maxRetries) {
        throw error;
      }
      await new Promise((r) => setTimeout(r, delayMs * attempt));
      // Attempt to reconnect
      try {
        if (mongoose.connection.readyState !== 1) {
          await mongoose.connect(mongoose.connection.getUri(), {
            serverSelectionTimeoutMS: 10000,
            socketTimeoutMS: 15000,
            family: 4,
          });
        }
      } catch (reconnectError) {
        // Reconnect failed, will retry
      }
    }
  }
  throw lastError;
}

const DEFAULT_CONFIG = {
  maxRetries: 1,
  retryDelayMs: 5000,
  callTimeoutMs: 600000,
  gapBetweenCallsMs: 0,
};

// Parse and normalize a raw phone-number string into valid/invalid arrays.
function parseAndNormalizeNumbers(input) {
  if (!input || typeof input !== "string") {
    return {
      numbers: [],
      errors: ["Phone number input is required."],
    };
  }

  const rawNumbers = input
    .split(/[\n,;]+/)
    .map((number) => number.trim())
    .filter((number) => number.length > 0);

  const numbers = [];
  const errors = [];

  for (const original of rawNumbers) {
    try {
      const normalized = normalizeAndDedup([original]);

      if (normalized.valid.length > 0) {
        numbers.push({
          original,
          normalized: normalized.valid[0].normalized,
        });
      } else {
        errors.push(
          `${original}: ${normalized.invalid.map((i) => i.reason).join(", ")}`,
        );
      }
    } catch (error) {
      errors.push(`${original}: ${error.message}`);
    }
  }

  return { numbers, errors };
}

// Create a bulk call campaign + recipients (embedded in BulkCall.phoneNumbers).
// Does NOT start calling - caller must POST /start explicitly.
async function createBulkCall({ name, phoneNumbers, config = {} }) {
  const bulkId = `BULK_${randomUUID()}`;

  const mergedConfig = {
    ...DEFAULT_CONFIG,
    ...config,
  };

  // phoneNumbers already arrive pre-normalized from parseAndNormalizeNumbers.
  // Build recipients directly from the validated input.
  const recipients = phoneNumbers.map((n) => ({
    original: n.original,
    normalized: n.normalized,
    status: "pending",
  }));

  const invalid = []; // already filtered by parseAndNormalizeNumbers

  const bulkCall = await BulkCall.create({
    bulkId,
    name: name || "Bulk Dial Campaign",
    phoneNumbers: recipients,
    totalNumbers: recipients.length,
    config: mergedConfig,
    status: "created",
  });

  return {
    success: true,
    bulkId,
    bulkCall,
    totalNumbers: recipients.length,
    validNumbers: recipients.length,
    invalidNumbers: invalid.length,
    errors: invalid.length > 0 ? invalid : undefined,
    message: `Bulk campaign created with ${recipients.length} valid number(s)`,
  };
}

// Get bulk call by ID.
async function getBulkCall(bulkId) {
  return await BulkCall.findOne({ bulkId }).lean();
}

// List bulk calls with server-side pagination.
// Returns { bulkCalls, total, page, limit, totalPages }.
// Preserves backward compatibility: listBulkCalls(limit) still works.
async function listBulkCallsPaginated({
  limit = 50,
  page = 1,
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  const safePage = Math.max(1, Number(page) || 1);
  const skip = (safePage - 1) * safeLimit;

  const [bulkCalls, total] = await Promise.all([
    BulkCall.find({})
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    BulkCall.countDocuments({}),
  ]);

  return {
    bulkCalls,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(total / safeLimit),
  };
}

// List bulk calls.
async function listBulkCalls(limit = 50) {
  return await BulkCall.find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
}

// Update campaign statistics/progress.
async function updateBulkCallProgress(bulkId, updates) {
  return await retryMongoOp(async () => {
    return await BulkCall.findOneAndUpdate(
      { bulkId },
      { $set: updates },
      { returnDocument: "after", runValidators: true },
    ).lean();
  });
}

// Update campaign progress ONLY if still running.
// Returns updated document or null if campaign is no longer running.
async function updateBulkCallProgressIfRunning(bulkId, updates) {
  return await retryMongoOp(async () => {
    return await BulkCall.findOneAndUpdate(
      { bulkId, status: "running" },
      { $set: updates },
      { returnDocument: "after", runValidators: true },
    ).lean();
  });
}

// Update one phone-number entry within the campaign.
async function updateNumberStatus(bulkId, index, updates) {
  const setUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    setUpdates[`phoneNumbers.${index}.${key}`] = value;
  }

  return await retryMongoOp(async () => {
    return await BulkCall.findOneAndUpdate(
      { bulkId },
      { $set: setUpdates },
      { returnDocument: "after", runValidators: true },
    ).lean();
  });
}

// Mark campaign status.
async function setCampaignStatus(bulkId, status) {
  const update = { status };
  if (status === "running") {
    update.startedAt = new Date();
  }
  if (status === "completed" || status === "cancelled" || status === "failed") {
    update.completedAt = new Date();
  }
  return await updateBulkCallProgress(bulkId, update);
}

// Atomically transition campaign from "created" to "running".
// Returns the updated document if the transition succeeded,
// or null if the campaign was not in "created" state (already started,
// completed, failed, cancelled, etc.).
async function startBulkCallCampaign(bulkId) {
  return await BulkCall.findOneAndUpdate(
    { bulkId, status: "created" },
    {
      $set: {
        status: "running",
        startedAt: new Date(),
      },
    },
    { returnDocument: "after", runValidators: true },
  ).lean();
}

module.exports = {
  parseAndNormalizeNumbers,
  createBulkCall,
  getBulkCall,
  listBulkCalls,
  listBulkCallsPaginated,
  updateBulkCallProgress,
  updateNumberStatus,
  setCampaignStatus,
  startBulkCallCampaign,
  DEFAULT_CONFIG,
  updateBulkCallProgressIfRunning,
  retryMongoOp,
};