// ============================================================
// BULK CALL SERVICE (call folder)
// ============================================================
// Re-exports campaign CRUD from the main bulkCall service.
// The activeBulkProcessors Map is defined in bulkCallProcessor.js
// and accessed via its exported functions (pauseBulkCall, etc.).
// ============================================================

// Re-export campaign CRUD from the main bulkCall service
const {
  parseAndNormalizeNumbers,
  createBulkCall,
  getBulkCall,
  listBulkCalls,
  updateBulkCallProgress,
  updateNumberStatus,
  updateBulkCallProgressIfRunning,
} = require("../bulkCall/bulkCallService");

module.exports =
  {
    parseAndNormalizeNumbers,
    createBulkCall,
    getBulkCall,
    listBulkCalls,
    updateBulkCallProgress,
    updateNumberStatus,
    updateBulkCallProgressIfRunning,
  };