// ============================================================
// TEMPORARY CALL TRANSCRIPT
// ============================================================
// Temporarily stores the conversation between the customer and AI
// while the call is active. The transcript is cleared after the call.
// ============================================================

// Creates an empty transcript for a new call.
function createTranscript() {
  return [];
}

// Adds a customer or AI message to the transcript.
// Supports enriched transcript metadata while preserving
// backward compatibility with existing type/text fields.
function addTranscript(conversation, transcript) {
  if (!Array.isArray(conversation)) {
    return;
  }

  if (!transcript) {
    return;
  }

  if (!transcript.text) {
    return;
  }

  const entry = {
    type: transcript.type === "user" ? "user" : "assistant",
    text: String(transcript.text).trim(),
  };

  // Preserve existing metadata if provided
  if (transcript.status) {
    entry.status = transcript.status;
  }
  if (transcript.turnId) {
    entry.turnId = transcript.turnId;
  }
  if (transcript.timestamp) {
    entry.timestamp = transcript.timestamp;
  }
  if (transcript.eventSequence) {
    entry.eventSequence = transcript.eventSequence;
  }
  if (transcript.languageCode) {
    entry.languageCode = transcript.languageCode;
  }
  if (transcript.speakerLabel) {
    entry.speakerLabel = transcript.speakerLabel;
  }
  if (transcript.interrupted) {
    entry.interrupted = true;
  }
  if (transcript.incomplete) {
    entry.incomplete = true;
  }

  // Merge logic: if last entry is same speaker and not final, replace it
  const lastIdx = conversation.length - 1;
  if (
    lastIdx >= 0 &&
    conversation[lastIdx].type === entry.type &&
    !conversation[lastIdx].status
  ) {
    conversation[lastIdx] = entry;
  } else {
    conversation.push(entry);
  }
}

// Clears the temporary transcript when the call is finished.
function clearTranscript(conversation) {
  if (!Array.isArray(conversation)) {
    return;
  }

  conversation.length = 0;
}

module.exports = {
  createTranscript,
  addTranscript,
  clearTranscript,
};
