// test/gemini_live/07_throwing_onerror_callback.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('throwing onError callback does not prevent session cleanup', async () => {
  const transcripts = [];
  let callbackThrew = false;

  const initPromise = createGeminiLiveSession({
    direction: 'inbound',
    onTranscript: (t) => transcripts.push(t),
    onError: (err) => {
      callbackThrew = true;
      throw new Error('Callback error: ' + err.message);
    },
  });

  await waitForConnect();
  releaseConnect();

  const callbacks = getCapturedCallbacks();
  callbacks.onopen();
  const session = await initPromise;

  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: 'Hello', finished: false },
    },
  });

  callbacks.onerror(new Error('Network error'));
  await getMockSession().waitForClose();

  assert.strictEqual(callbackThrew, true, 'external onError callback must have been called and thrown');
  assert.strictEqual(session.isClosed(), true, 'session must be closed despite callback throwing');
  assert.strictEqual(transcripts.length, 1, 'transcript must be finalized despite callback throwing');
  assert.strictEqual(transcripts[0].status, 'incomplete', 'transcript finalized as incomplete');
  assert.strictEqual(transcripts[0].text, 'Hello');
  assert.strictEqual(getMockSession().getCalls().close.length, 1, 'session.close() called exactly once');
});
