// ============================================================
// BULK CALL SERVICE (call folder)
// ============================================================
// In-memory store for currently running campaign processors.
// Re-exports campaign CRUD from the main bulkCall service.
// ============================================================

// In-memory store for currently running campaign processors.
//
// This is acceptable for the current single-server MVP.
// Later, move campaign locks/state to Redis or a queue such
// as BullMQ when running multiple backend instances.
const activeBulkProcessors =
  new Map();

// Re-export campaign CRUD from the main bulkCall service
const {
  parseAndNormalizeNumbers,
  createBulkCall,
  getBulkCall,
  listBulkCalls,
  updateBulkCallProgress,
  updateNumberStatus,
} = require("../bulkCall/bulkCallService");

module.exports =
  {
    parseAndNormalizeNumbers,
    createBulkCall,
    getBulkCall,
    listBulkCalls,
    updateBulkCallProgress,
    updateNumberStatus,
    activeBulkProcessors,
  };