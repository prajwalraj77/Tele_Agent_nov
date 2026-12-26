// test/gemini_live/01_established_session_onerror.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setupMock, teardownMock } = require('./shared/setup.cjs');
const mockGenAI = require('./shared/mockGenAI.cjs');
const { waitForConnect, getCapturedCallbacks, getMockSession, releaseConnect } = mockGenAI.__testUtils;

before(() => setupMock());
after(() => teardownMock());

const { createGeminiLiveSession } = require('../../services/gemini/geminiLive.js');

test('established session onerror closes session and finalizes transcripts', async () => {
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

  assert.strictEqual(session.isClosed(), true, 'session.isClosed() must be true after onerror');
  assert.strictEqual(transcripts.length, 2, 'both customer and agent buffers must be finalized as incomplete');
  assert.strictEqual(transcripts[0].type, 'user');
  assert.strictEqual(transcripts[0].status, 'incomplete');
  assert.strictEqual(transcripts[0].text, 'Customer said hello');
  assert.strictEqual(transcripts[1].type, 'assistant');
  assert.strictEqual(transcripts[1].status, 'incomplete');
  assert.strictEqual(transcripts[1].text, 'Agent was responding');
  assert.strictEqual(getMockSession().getCalls().close.length, 1, 'session.close() called exactly once');
});
