// test/gemini_live/06_pre_ready_error.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('onerror before onopen rejects initPromise and calls session.close()', async () => {
  const transcripts = [];

  // Start initialization - DO NOT AWAIT
  const initPromise = createGeminiLiveSession({
    direction: 'inbound',
    onTranscript: (t) => transcripts.push(t),
  });

  // Wait for connect capture - callbacks captured
  await waitForConnect();
  // Release the connection so the connect promise resolves
  releaseConnect();
  // DO NOT trigger onopen - session not yet ready

  // Trigger onerror BEFORE onopen
  const callbacks = getCapturedCallbacks();
  callbacks.onerror(new Error('Connection failed'));

  // Wait for initPromise to settle
  const results = await Promise.allSettled([initPromise]);
  const result = results[0];

  // ASSERTIONS
  assert.strictEqual(result.status, 'rejected', 'initPromise must reject on pre-ready error');
  assert.ok(result.reason, 'rejection reason must exist');
  assert.ok(result.reason.message.includes('Connection failed'), 'error must be propagated');

  // session.close() must have been called by outer catch block
  const mockSession = getMockSession();
  assert.strictEqual(mockSession.getCalls().close.length, 1, 'session.close() called by outer catch block');
});
