const mongoose = require("mongoose");

const settingsSchema = new mongoose.Schema(
  {
    voiceName: {
      type: String,
      default: "Kore",
      trim: true,
    },
    voiceGender: {
      type: String,
      enum: ["all", "male", "female"],
      default: "all",
    },
    speakingStyle: {
      type: String,
      enum: ["professional", "friendly", "calm", "energetic", "conversational"],
      default: "professional",
    },
    customSpeakingInstructions: {
      type: String,
      default: "",
      maxlength: 2000,
    },
  },
  { timestamps: true }
);

// Ensure only one settings document exists
settingsSchema.index({}, { unique: true });

module.exports = mongoose.model("Settings", settingsSchema);