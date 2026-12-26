// test/gemini_live/04_onerror_then_onclose_idempotent.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('onerror then onclose does not duplicate transcripts or double-close', async () => {
  const transcripts = [];

  const initPromise = createGeminiLiveSession({
    direction: 'inbound',
    onTranscript: (t) => transcripts.push(t),
  });

  await waitForConnect();
  releaseConnect();

  const callbacks = getCapturedCallbacks();
  callbacks.onopen();
  const session = await initPromise;

  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: 'Customer said hello', finished: false },
      outputTranscription: { text: 'Agent was responding', finished: false },
    },
  });
  assert.strictEqual(transcripts.length, 0, 'unfinished transcriptions not yet flushed');

  callbacks.onerror(new Error('Network error'));
  await getMockSession().waitForClose();

  const countAfterError = transcripts.length;

  callbacks.onclose({});

  assert.strictEqual(transcripts.length, countAfterError, 'onclose must not create duplicate transcripts');
  assert.strictEqual(session.isClosed(), true, 'session remains closed after onclose');
  assert.strictEqual(getMockSession().getCalls().close.length, 1, 'session.close() called exactly once');
});
