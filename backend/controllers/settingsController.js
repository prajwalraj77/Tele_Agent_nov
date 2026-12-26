const Settings = require("../models/Settings");

// Valid Gemini Live voice names (as of 2024)
const VALID_VOICES = [
  // Female voices
  { name: "Kore", gender: "female", description: "Firm" },
  { name: "Aoede", gender: "female", description: "Breezy" },
  { name: "Zephyr", gender: "female", description: "Bright" },
  { name: "Aoede", gender: "female", description: "Breezy" },
  { name: "Charon", gender: "male", description: "Informative" },
  { name: "Puck", gender: "male", description: "Upbeat" },
  { name: "Fenrir", gender: "male", description: "Excitable" },
  { name: "Enceladus", gender: "male", description: "Breathy" },
  { name: "Iapetus", gender: "male", description: "Clear" },
  { name: "Umbriel", gender: "female", description: "Easy-going" },
  { name: "Algenib", gender: "male", description: "Gravelly" },
  { name: "Rasalgethi", gender: "male", description: "Informative" },
  { name: "Laomedeia", gender: "female", description: "Upbeat" },
  { name: "Achernar", gender: "male", description: "Soft" },
  { name: "Algieba", gender: "female", description: "Smooth" },
  { name: "Despina", gender: "female", description: "Gentle" },
  { name: "Erinome", gender: "female", description: "Clear" },
  { name: "Algenib", gender: "male", description: "Gravelly" },
  { name: "Rasalgethi", gender: "male", description: "Informative" },
  { name: "Laomedeia", gender: "female", description: "Upbeat" },
  { name: "Achernar", gender: "male", description: "Soft" },
  { name: "Algieba", gender: "female", description: "Smooth" },
  { name: "Despina", gender: "female", description: "Gentle" },
  { name: "Erinome", gender: "female", description: "Clear" },
  { name: "Puck", gender: "male", description: "Upbeat" },
  { name: "Charon", gender: "male", description: "Informative" },
  { name: "Aoede", gender: "female", description: "Breezy" },
  { name: "Zephyr", gender: "female", description: "Bright" },
  { name: "Aoede", gender: "female", description: "Breezy" },
  { name: "Kore", gender: "female", description: "Firm" },
  { name: "Puck", gender: "male", description: "Upbeat" },
  { name: "Charon", gender: "male", description: "Informative" },
  { name: "Zephyr", gender: "female", description: "Bright" },
  { name: "Fenrir", gender: "male", description: "Excitable" },
  { name: "Enceladus", gender: "male", description: "Breathy" },
  { name: "Iapetus", gender: "male", description: "Clear" },
  { name: "Umbriel", gender: "female", description: "Easy-going" },
  { name: "Algenib", gender: "male", description: "Gravelly" },
  { name: "Rasalgethi", gender: "male", description: "Informative" },
  { name: "Laomedeia", gender: "female", description: "Upbeat" },
  { name: "Achernar", gender: "male", description: "Soft" },
  { name: "Algieba", gender: "female", description: "Smooth" },
  { name: "Despina", gender: "female", description: "Gentle" },
  { name: "Erinome", gender: "female", description: "Clear" },
  { name: "Sulafat", gender: "female", description: "Warm" },
  { name: "Kore", gender: "female", description: "Firm" },
  { name: "Aoede", gender: "female", description: "Breezy" },
  { name: "Zephyr", gender: "female", description: "Bright" },
];

const VALID_SPEAKING_STYLES = [
  "professional",
  "friendly",
  "calm",
  "energetic",
  "conversational",
];

// Remove duplicates from voice list
const uniqueVoices = Array.from(
  new Map(VALID_VOICES.map((v) => [v.name, v])).values()
);

async function getSettings(req, res) {
  try {
    let settings = await Settings.findOne();
    if (!settings) {
      // Return defaults if no settings exist
      settings = {
        voiceName: "Kore",
        voiceGender: "all",
        speakingStyle: "professional",
        customSpeakingInstructions: "",
      };
    }
    const settingsObj = settings.toObject ? settings.toObject() : settings;
    res.json({
      success: true,
      settings: {
        ...settingsObj,
        availableVoices: uniqueVoices,
        validSpeakingStyles: VALID_SPEAKING_STYLES,
      },
    });
  } catch (error) {
    console.error("Error fetching settings:", error);
    res.status(500).json({ success: false, message: "Failed to fetch settings" });
  }
}

async function updateSettings(req, res) {
  try {
    const {
      voiceName,
      voiceGender,
      speakingStyle,
      customSpeakingInstructions,
    } = req.body;

    // Validate voice name
    if (voiceName) {
      const validVoice = VALID_VOICES.find((v) => v.name === voiceName);
      if (!validVoice) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid voice name" });
      }
    }

    // Validate voice gender
    if (voiceGender && !["all", "male", "female"].includes(voiceGender)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid voice gender" });
    }

    // Validate speaking style
    if (speakingStyle && !VALID_SPEAKING_STYLES.includes(speakingStyle)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid speaking style" });
    }

    // Validate custom instructions length
    if (
      customSpeakingInstructions &&
      customSpeakingInstructions.length > 2000
    ) {
      return res.status(400).json({
        success: false,
        message: "Custom instructions must be 2000 characters or less",
      });
    }

    // Update or create settings
    const settings = await Settings.findOneAndUpdate(
      {},
      {
        voiceName,
        voiceGender,
        speakingStyle,
        customSpeakingInstructions,
      },
      { new: true, upsert: true, runValidators: true }
    );

    res.json({
      success: true,
      message: "Settings saved successfully",
      settings: {
        ...settings.toObject(),
        availableVoices: uniqueVoices,
        validSpeakingStyles: VALID_SPEAKING_STYLES,
      },
    });
  } catch (error) {
    console.error("Error updating settings:", error);
    res.status(500).json({ success: false, message: "Failed to save settings" });
  }
}

async function getAvailableVoices(req, res) {
  try {
    const gender = req.query.gender; // optional: "male", "female", or "all"

    let voices = uniqueVoices;
    if (gender && gender !== "all") {
      voices = uniqueVoices.filter((v) => v.gender === gender);
    }

    res.json({
      success: true,
      voices,
      validSpeakingStyles: VALID_SPEAKING_STYLES,
    });
  } catch (error) {
    console.error("Error fetching voices:", error);
    res.status(500).json({ success: false, message: "Failed to fetch voices" });
  }
}

module.exports = {
  getSettings,
  updateSettings,
  getAvailableVoices,
};