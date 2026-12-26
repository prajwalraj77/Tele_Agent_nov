// ============================================================
// CALL IDEMPOTENCY LEDGER
// ============================================================
// Durable per-call idempotency ledger. Records whether a call's customer
// projection (counter increments) has been applied.
//
// This is the source of truth for "has callId already contributed its
// customer counters?" It is independent of Customer.projectedCallIds
// (which is bounded/trimmed and therefore cannot be relied upon for
// permanent idempotency) and independent of Call.summaryStatus
// (which only marks the call as fully completed).
//
// The ledger is unbounded: entries are small (callId + customerId + status)
// and can be archived or TTL-evicted later without affecting correctness.
// A unique index on callId guarantees at-most-once application even under
// concurrent retries.
//
// Call records themselves are never deleted (per TeleAgent retention
// policy), so Call.summaryStatus / customerProjectionApplied also serve as
// a durable idempotency marker. This ledger adds a second layer for the
// crash-recovery window between customer update and Call completion.
// ============================================================

const mongoose = require("mongoose");

const callIdempotencyLedgerSchema = new mongoose.Schema(
  {
    callId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    customerId: {
      type: String,
      required: false,
      index: true,
    },
    // "pending" = ledger reserved, customer counters being applied
    // "applied" = customer counters applied successfully
    // "completed" = call fully finalized (summaryStatus: completed)
    status: {
      type: String,
      enum: ["pending", "applied", "completed"],
      default: "pending",
      index: true,
    },
    appliedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

callIdempotencyLedgerSchema.index({ status: 1, updatedAt: 1 });

module.exports = mongoose.model(
  "CallIdempotencyLedger",
  callIdempotencyLedgerSchema,
  "callIdempotencyLedger",
);
