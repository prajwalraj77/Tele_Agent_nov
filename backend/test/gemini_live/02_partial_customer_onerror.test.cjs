// test/gemini_live/02_partial_customer_onerror.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('partial customer transcript onerror finalizes as incomplete', async () => {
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
      inputTranscription: { text: 'Customer partial', finished: false },
    },
  });
  assert.strictEqual(transcripts.length, 0, 'unfinished customer transcription not yet flushed');

  callbacks.onerror(new Error('Network error'));
  await getMockSession().waitForClose();

  assert.strictEqual(session.isClosed(), true);
  assert.strictEqual(transcripts.length, 1, 'customer buffer finalized as incomplete');
  assert.strictEqual(transcripts[0].type, 'user');
  assert.strictEqual(transcripts[0].status, 'incomplete');
  assert.strictEqual(transcripts[0].text, 'Customer partial');
  assert.strictEqual(getMockSession().getCalls().close.length, 1);
});
