// Shared test utilities for transcript buffering tests (updated for new architecture)

let capturedTranscripts = [];
let customerTranscriptBuffer = "";
let agentTranscriptBuffer = "";
let customerTurnId = 0;
let agentTurnId = 0;
let eventSequence = 0;

// Per-buffer flush tracking (prevents duplicate flush of same utterance)
let customerFlushed = false;
let agentFlushed = false;

// Session-closed state (prevents events after genuine session termination)
let sessionClosed = false;

function flushCustomerTranscript(status) {
  // Prevent duplicate flush of same utterance
  if (customerFlushed || sessionClosed) {
    return null;
  }
  if (!customerTranscriptBuffer) {
    return null;
  }

  eventSequence++;
  const turnId = ++customerTurnId;
  const transcript = {
    type: "user",
    text: customerTranscriptBuffer.trim(),
    status,
    turnId,
    timestamp: Date.now(),
    eventSequence: eventSequence++,
  };
  if (status === "completed" || status === "incomplete" || status === "interrupted") {
    capturedTranscripts.push(transcript);
  }
  customerTranscriptBuffer = "";
  customerFlushed = true; // Mark this utterance as flushed
  return turnId;
}

function flushAgentTranscript(status) {
  // Prevent duplicate flush of same utterance
  if (agentFlushed || sessionClosed) {
    return null;
  }
  if (!agentTranscriptBuffer) {
    return null;
  }

  eventSequence++;
  const turnId = ++agentTurnId;
  const transcript = {
    type: "assistant",
    text: agentTranscriptBuffer.trim(),
    status,
    turnId,
    timestamp: Date.now(),
    eventSequence: eventSequence++,
  };
  if (status === "completed" || status === "incomplete" || status === "interrupted") {
    capturedTranscripts.push(transcript);
  }
  agentTranscriptBuffer = "";
  agentFlushed = true; // Mark this utterance as flushed
  return turnId;
}

function finalizeTranscripts() {
  if (sessionClosed) return;

  if (customerTranscriptBuffer) {
    flushCustomerTranscript("incomplete");
  }
  if (agentTranscriptBuffer) {
    flushAgentTranscript("incomplete");
  }

  sessionClosed = true;
}

function resetCustomerFlushed() {
  customerFlushed = false;
}

function resetAgentFlushed() {
  agentFlushed = false;
}

// Simulate new transcription arriving (auto-reset flushed flag)
function addCustomerTranscription(text) {
  if (customerFlushed) {
    resetCustomerFlushed();
  }
  customerTranscriptBuffer += text;
}

function addAgentTranscription(text) {
  if (agentFlushed) {
    resetAgentFlushed();
  }
  agentTranscriptBuffer += text;
}

function finalizeTranscripts() {
  if (sessionClosed) return;

  if (customerTranscriptBuffer) {
    flushCustomerTranscript("incomplete");
  }
  if (agentTranscriptBuffer) {
    flushAgentTranscript("incomplete");
  }

  sessionClosed = true;
}

function resetCustomerFlushed() {
  customerFlushed = false;
}

function resetAgentFlushed() {
  agentFlushed = false;
}

function resetState() {
  capturedTranscripts.length = 0;
  customerTranscriptBuffer = "";
  agentTranscriptBuffer = "";
  customerTurnId = 0;
  agentTurnId = 0;
  eventSequence = 0;
  customerFlushed = false;
  agentFlushed = false;
  sessionClosed = false;
}

function getCapturedTranscripts() { return capturedTranscripts; }
function getCustomerBuffer() { return customerTranscriptBuffer; }
function setCustomerBuffer(val) { customerTranscriptBuffer = val; }
function getAgentBuffer() { return agentTranscriptBuffer; }
function setAgentBuffer(val) { agentTranscriptBuffer = val; }
function getSessionClosed() { return sessionClosed; }
function setSessionClosed(val) { sessionClosed = val; }

function getState() {
  return {
    capturedTranscripts: [...capturedTranscripts],
    customerTranscriptBuffer,
    agentTranscriptBuffer,
    customerTurnId,
    agentTurnId,
    customerFlushed,
    agentFlushed,
    sessionClosed,
    eventSequence,
  };
}

module.exports = {
  getState,
  resetState,
  flushCustomerTranscript,
  flushAgentTranscript,
  finalizeTranscripts,
  getCapturedTranscripts,
  getCustomerBuffer,
  setCustomerBuffer,
  getAgentBuffer,
  setAgentBuffer,
  getSessionClosed,
  setSessionClosed,
  resetCustomerFlushed,
  resetAgentFlushed,
  addCustomerTranscription,
  addAgentTranscription,
};