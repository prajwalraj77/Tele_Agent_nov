// ============================================================
// CUSTOMER MODEL
// ============================================================
// Defines the MongoDB structure for a customer.
// ============================================================

const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    customerId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    name: {
      type: String,
      default: null,
      trim: true,
    },

    phoneNumber: {
      type: String,
      default: null,
      unique: true,
      sparse: true,
      index: true,
    },

    email: {
      type: String,
      default: null,
      trim: true,
    },

    source: {
      type: String,
      default: "crm",
    },

    // Rolling summary of the customer's overall conversation history.
    conversationSummary: {
      type: String,
      default: null,
    },

    // Overall customer engagement/interest score from 0 to 100.
    conversationRate: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },

    // Kept for compatibility with older records.
    latestSummary: {
      type: String,
      default: null,
    },

    latestCallId: {
      type: String,
      default: null,
      index: true,
    },

    latestCallAt: {
      type: Date,
      default: null,
    },

    interestStatus: {
      type: String,
      enum: [
        "interested",
        "not_interested",
        "uncertain",
        null,
      ],
      default: null,
    },

    // Customer interest score from 0-100 based on accumulated conversation history
    interestScore: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },

    // projectedCallIds tracks which Call records have contributed their
    // customer counters to this customer. Used to make customer projection
    // idempotent (exactly-once counter increment per call) without requiring
    // multi-document MongoDB transactions. Bounded in application code (trimmed
    // to the most recent entries) so it never grows indefinitely on Customer.
    // Durable per-call duplicate protection is enforced on the Call document
    // (summaryStatus/customerProjectionApplied), independent of this array.
    projectedCallIds: {
      type: [String],
      default: [],
    },

    // recentCalls holds the latest N individual call summaries/details embedded
    // on the Customer for fast CRM recall. Capped at 20 entries; older entries
    // are dropped whenever a new call is finalized. Full Call records remain in
    // the Call collection and are never deleted as part of this retention rule.
    recentCalls: {
      type: [
        {
          callId: { type: String, default: null },
          phoneNumber: { type: String, default: null },
          endedAt: { type: Date, default: null },
          durationSeconds: { type: Number, default: 0 },
          callOutcome: { type: String, default: null },
          interestStatus: { type: String, default: null },
          interestScore: { type: Number, default: null },
          summary: { type: String, default: null },
        },
      ],
      default: [],
    },

    // Prevents future calls once the customer is not interested.
    doNotCall: {
      type: Boolean,
      default: false,
      index: true,
    },

    followUpRequired: {
      type: Boolean,
      default: false,
    },

    followUpDate: {
      type: Date,
      default: null,
    },

    followUpAt: {
      type: Date,
      default: null,
    },

    callbackReason: {
      type: String,
      default: null,
    },

    nextAction: {
      type: String,
      default: null,
    },

    // Call statistics
    totalCalls: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalIncomingCalls: {
      type: Number,
      default: 0,
      min: 0,
    },

    totalOutgoingCalls: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model(
  "Customer",
  customerSchema,
);