const express = require("express");
const {
  getSettings,
  updateSettings,
  getAvailableVoices,
} = require("../controllers/settingsController");

const router = express.Router();

// Get current settings
router.get("/", getSettings);

// Update settings
router.put("/", updateSettings);

// Get available voices (with optional gender filter)
router.get("/voices", getAvailableVoices);

module.exports = router;