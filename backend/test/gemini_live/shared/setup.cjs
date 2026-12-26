// test/gemini_live/shared/setup.cjs
const path = require('path');
const { Module } = require('module');
const mockGenAI = require('./mockGenAI.cjs');

let originalGenAICache = null;
let originalLiveCache = null;

// Resolve paths ONCE, relative to production geminiLive.js
const livePath = require.resolve('../../../services/gemini/geminiLive.js');
const liveDir = path.dirname(livePath);
const genaiPath = require.resolve('@google/genai', { paths: [liveDir] });

function setupMock() {
  // Preserve existing cache entries
  originalGenAICache = require.cache[genaiPath] || null;
  originalLiveCache = require.cache[livePath] || null;

  // Create a VALID loaded CommonJS cache entry using Module constructor
  const mockModule = new Module(genaiPath, null);
  mockModule.filename = genaiPath;
  mockModule.paths = Module._nodeModulePaths(liveDir);
  mockModule.loaded = true;
  mockModule.exports = mockGenAI;

  // Inject into require.cache
  require.cache[genaiPath] = mockModule;

  // Clear geminiLive.js so it re-requires with our mock
  delete require.cache[livePath];

  // Reset mock state
  mockGenAI.__testUtils.reset();
}

function teardownMock() {
  // Restore original cache entries EXACTLY
  if (originalGenAICache) {
    require.cache[genaiPath] = originalGenAICache;
  } else {
    delete require.cache[genaiPath];
  }
  if (originalLiveCache) {
    require.cache[livePath] = originalLiveCache;
  } else {
    delete require.cache[livePath];
  }
}

module.exports = { setupMock, teardownMock };
