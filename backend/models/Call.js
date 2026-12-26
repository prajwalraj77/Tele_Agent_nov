// ============================================================
// CALL MODEL
// ============================================================
// Defines the MongoDB structure for every phone call.
// ============================================================

const mongoose = require("mongoose");

const callSchema = new mongoose.Schema(
  {
    callId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    externalCallSid: {
      type: String,
      default: null,
      index: true,
    },

    customerId: {
      type: String,
      default: null,
      index: true,
    },

    bulkId: {
      type: String,
      default: null,
      index: true,
    },

    phoneNumber: {
      type: String,
      default: null,
    },

    direction: {
      type: String,
      enum: ["inbound", "outbound"],
      default: "outbound",
    },

    // Source of the call: single, bulk, inbound
    source: {
      type: String,
      enum: ["single", "bulk", "inbound"],
      default: "single",
    },

    // ========================================================
    // CALL STATUS
    // ========================================================
    //
    // Existing statuses are preserved because the current
    // Exotel/voice architecture already uses them.
    //
    // "no_answer" is added for bulk-call lifecycle handling.
    // ========================================================

    status: {
      type: String,
      enum: [
        "created",
        "initiated",
        "ringing",
        "answered",
        "completed",
        "failed",
        "no_answer",
      ],
      default: "initiated",
    },

    startedAt: {
      type: Date,
      default: Date.now,
    },

    answeredAt: {
      type: Date,
      default: null,
    },

    endedAt: {
      type: Date,
      default: null,
    },

    durationSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },

    summary: {
      type: String,
      default: null,
    },

    conversation: {
      type: [{
        type: { type: String, enum: ["user", "assistant"], required: true },
        text: { type: String, required: true },
        status: { type: String, enum: ["completed", "interrupted", "incomplete"], required: true },
        turnId: { type: Number, required: true },
        timestamp: { type: Number, required: true },
        eventSequence: { type: Number, required: true },
        languageCode: String,
        speakerLabel: String,
        interrupted: Boolean,
        incomplete: Boolean,
      }],
      default: [],
    },

    language: {
      type: String,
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

    callOutcome: {
      type: String,
      enum: [
        "normal",
        "callback_requested",
        "demo_visit_confirmed",
        "not_interested",
        "no_response",
        null,
      ],
      default: null,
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

    callbackStatus: {
      type: String,
      enum: [
        "pending",
        "processing",
        "completed",
        null,
      ],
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

    originalCallId: {
      type: String,
      default: null,
      index: true,
    },

    callbackCallId: {
      type: String,
      default: null,
      index: true,
    },

    // ========================================================
    // SUMMARY / ANALYSIS STATE
    // ========================================================

    summaryStatus: {
      type: String,
      enum: [
        "pending",
        "completed",
        "failed",
      ],
      default: "pending",
    },

    // analysisError captures the error message when post-call analysis
    // fails after telephony completion. Optional; null when analysis
    // succeeds or has not yet run.
    analysisError: {
      type: String,
      default: null,
    },

    // analysisFailedAt records when post-call analysis failed. Optional;
    // null when analysis succeeds or has not yet run.
    analysisFailedAt: {
      type: Date,
      default: null,
    },

    // Telephony metadata
    callerId: {
      type: String,
      default: null,
    },

    destinationNumber: {
      type: String,
      default: null,
    },

    recordingUrl: {
      type: String,
      default: null,
    },

    // ========================================================
    // FINALIZATION OWNERSHIP / CUSTOMER PROJECTION
    // ========================================================
    // finalizationClaimed is an atomic ownership claim used to make
    // per-call finalization concurrency-safe and idempotent on
    // standalone MongoDB (no multi-document transactions assumed).
    finalizationClaimed: {
      type: Boolean,
      default: false,
    },

    finalizationClaimedAt: {
      type: Date,
      default: null,
    },

    // customerProjectionApplied marks that this call's customer
    // counters/projection have been applied exactly once. Used for
    // crash recovery so a retried call never double-increments.
    customerProjectionApplied: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  },
);

module.exports =
  mongoose.model("Call", callSchema);