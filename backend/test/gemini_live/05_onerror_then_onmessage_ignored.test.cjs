// test/gemini_live/05_onerror_then_onmessage_ignored.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('onmessage after onerror is ignored, no new transcripts created', async () => {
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
      inputTranscription: { text: 'Hello', finished: true },
    },
  });
  assert.strictEqual(transcripts.length, 1, 'finished transcript is flushed');
  assert.strictEqual(transcripts[0].status, 'completed');

  callbacks.onerror(new Error('Network error'));
  await getMockSession().waitForClose();
  assert.strictEqual(session.isClosed(), true);

  callbacks.onmessage({
    serverContent: {
      inputTranscription: { text: 'Late message', finished: true },
    },
  });

  assert.strictEqual(session.isClosed(), true, 'session remains closed');
  assert.strictEqual(transcripts.length, 1, 'no new transcripts after onerror');
  assert.strictEqual(transcripts[0].text, 'Hello');
  assert.strictEqual(getMockSession().getCalls().close.length, 1);
});
