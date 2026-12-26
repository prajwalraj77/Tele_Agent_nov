// test/gemini_live/shared/mockGenAI.cjs
// Mock @google/genai with deterministic two-stage connect handshake

let currentMockSession = null;
let capturedCallbacks = null;
let connectCapturedDeferred = null;
let connectReleasedDeferred = null;

function createMockSession() {
  const calls = { close: [], sendRealtimeInput: [], sendToolResponse: [] };
  const closeDeferred = { promise: null, resolve: null };
  closeDeferred.promise = new Promise((resolve) => { closeDeferred.resolve = resolve; });

  return {
    close: async () => { calls.close.push({}); closeDeferred.resolve(); },
    sendRealtimeInput: (...args) => { calls.sendRealtimeInput.push(args); },
    sendToolResponse: (...args) => { calls.sendToolResponse.push(args); },
    getCalls: () => calls,
    waitForClose: () => closeDeferred.promise,
  };
}

function resetAll() {
  currentMockSession = createMockSession();
  capturedCallbacks = null;
  connectCapturedDeferred = { promise: null, resolve: null };
  connectCapturedDeferred.promise = new Promise((resolve) => { connectCapturedDeferred.resolve = resolve; });
  connectReleasedDeferred = { promise: null, resolve: null };
  connectReleasedDeferred.promise = new Promise((resolve) => { connectReleasedDeferred.resolve = resolve; });
}
resetAll();

const mockGenAI = {
  GoogleGenAI: function(config) {
    this.config = config;
    this.live = {
      connect: async ({ callbacks }) => {
        capturedCallbacks = callbacks || {};
        // Stage 1: Signal that callbacks have been captured
        connectCapturedDeferred.resolve();
        // Stage 2: Wait for test to release the connection
        await connectReleasedDeferred.promise;
        return currentMockSession;
      },
    };
  },
  Modality: { AUDIO: 'AUDIO' },

  __testUtils: {
    getMockSession: () => currentMockSession,
    getCapturedCallbacks: () => capturedCallbacks,
    waitForConnect: () => connectCapturedDeferred.promise,
    releaseConnect: () => connectReleasedDeferred.resolve(),
    reset: resetAll,
  },
};

module.exports = mockGenAI;
