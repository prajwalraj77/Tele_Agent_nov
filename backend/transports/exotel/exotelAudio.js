// ============================================================
// EXOTEL AUDIO
// ============================================================
// Handles Gemini-to-Exotel audio conversion, buffering, playback,
// customer speech detection, and audio interruptions.
// ============================================================

// Explicit input encoding override from environment.
// Exotel media_format reports encoding: "base64" which is the TRANSPORT
// encoding, not the audio codec. This env var allows operators to
// explicitly configure the actual audio codec (pcm16, mulaw, alaw)
// when Exotel's metadata is insufficient.
// Set EXOTEL_INPUT_ENCODING=pcm16, EXOTEL_INPUT_ENCODING=mulaw, or
// EXOTEL_INPUT_ENCODING=alaw.
function _normalizeEnvEncoding(encoding) {
  if (!encoding) return null;
  const e = String(encoding).toLowerCase().replace(/[_-]/g, '');
  if (e === 'mulaw' || e === 'g711mulaw' || e === 'g711ulaw') return 'mulaw';
  if (e === 'alaw' || e === 'g711alaw' || e === 'g711alaw') return 'alaw';
  if (e === 'pcm16' || e === 'linear16' || e === 'l16') return 'pcm16';
  return null;
}

const EXPLICIT_INPUT_ENCODING = _normalizeEnvEncoding(
  process.env.EXOTEL_INPUT_ENCODING,
);

// Resamples Gemini PCM16 audio from 24kHz to the Exotel stream rate.
class StreamingPcm16Resampler {
  constructor(
    inputSampleRate,
    outputSampleRate,
  ) {
    this.inputSampleRate =
      inputSampleRate;

    this.outputSampleRate =
      outputSampleRate;

    this.step =
      inputSampleRate /
      outputSampleRate;

    this.samples = [];
    this.position = 0;
  }

  // Converts a Gemini Base64 PCM16 chunk into the Exotel sample rate.
  process(base64Audio) {
    if (!base64Audio) {
      return null;
    }

    const inputBuffer =
      Buffer.from(
        base64Audio,
        "base64",
      );

    if (inputBuffer.length < 2) {
      return null;
    }

    const sampleCount =
      Math.floor(
        inputBuffer.length / 2,
      );

    for (
      let i = 0;
      i < sampleCount;
      i++
    ) {
      this.samples.push(
        inputBuffer.readInt16LE(
          i * 2,
        ),
      );
    }

    const output = [];

    while (
      this.position + 1 <
      this.samples.length
    ) {
      const index =
        Math.floor(
          this.position,
        );

      const fraction =
        this.position -
        index;

      const sample1 =
        this.samples[index];

      const sample2 =
        this.samples[index + 1];

      const value =
        sample1 +
        (sample2 - sample1) *
          fraction;

      output.push(
        Math.max(
          -32768,
          Math.min(
            32767,
            Math.round(value),
          ),
        ),
      );

      this.position +=
        this.step;
    }

    const discardCount =
      Math.max(
        0,
        Math.floor(
          this.position,
        ),
      );

    if (discardCount > 0) {
      this.samples.splice(
        0,
        discardCount,
      );

      this.position -=
        discardCount;
    }

    if (
      output.length === 0
    ) {
      return null;
    }

    const outputBuffer =
      Buffer.allocUnsafe(
        output.length * 2,
      );

    for (
      let i = 0;
      i < output.length;
      i++
    ) {
      outputBuffer.writeInt16LE(
        output[i],
        i * 2,
      );
    }

    return outputBuffer;
  }

  // Clears the resampler state.
  reset() {
    this.samples = [];
    this.position = 0;
  }
}

// Creates the audio functions used by the Exotel stream handler.
function createExotelAudio(
  ws,
  state,
  exotelClient,
  {
    onCustomerSpeech = null,
  } = {},
) {
  // Calculates RMS to detect customer speech.
  function calculateRmsFromBase64(
    base64Audio,
  ) {
    if (!base64Audio) {
      return 0;
    }

    let buffer;

    try {
      buffer =
        Buffer.from(
          base64Audio,
          "base64",
        );
    } catch {
      return 0;
    }

    if (buffer.length < 2) {
      return 0;
    }

    let sumSquares = 0;
    let sampleCount = 0;

    for (
      let i = 0;
      i + 1 < buffer.length;
      i += 2
    ) {
      const sample =
        buffer.readInt16LE(i);

      const normalized =
        sample / 32768;

      sumSquares +=
        normalized *
        normalized;

      sampleCount++;
    }

    if (sampleCount === 0) {
      return 0;
    }

    return Math.sqrt(
      sumSquares /
        sampleCount,
    );
  }

  // Updates Exotel audio settings and creates the matching resampler.
  function configureExotelMediaFormat(
    mediaFormat,
  ) {
    const nextSampleRate =
      Number(
        mediaFormat?.sample_rate ||
          mediaFormat?.sampleRate ||
          mediaFormat?.rate,
      );

    if (
      !Number.isFinite(
        nextSampleRate,
      ) ||
      nextSampleRate <= 0
    ) {
      return;
    }

    if (
      nextSampleRate ===
        state.exotelSampleRate &&
      state.geminiToExotelResampler
    ) {
      return;
    }

    state.exotelSampleRate =
      nextSampleRate;

    state.chunkSize =
      Math.max(
        Math.round(
          state.exotelSampleRate *
            0.1 *
            2,
        ),
        state.MIN_EXOTEL_CHUNK_BYTES,
      );

    state.playbackChunkDurationMs =
      (
        state.chunkSize /
        (
          state.exotelSampleRate *
          2
        )
      ) *
      1000;

    state.outputPcmBuffer =
      Buffer.alloc(0);

    state.geminiToExotelResampler =
      new StreamingPcm16Resampler(
        24000,
        state.exotelSampleRate,
      );

    console.log(
      "Exotel sample rate:",
      state.exotelSampleRate,
    );

    console.log(
      "Exotel chunk size:",
      state.chunkSize,
    );

    console.log(
      "Exotel playback chunk duration:",
      `${state.playbackChunkDurationMs.toFixed(1)} ms`,
    );
  }

  // Clears queued AI audio and resets playback state.
  function clearLocalAudio() {
    state.audioQueue = [];
    state.outputPcmBuffer =
      Buffer.alloc(0);

    state.pendingAudio = [];
    state.totalQueuedBytes = 0;
    state.aiCurrentlySpeaking =
      false;

    if (
      state.geminiToExotelResampler &&
      typeof state
        .geminiToExotelResampler
        .reset === "function"
    ) {
      state.geminiToExotelResampler.reset();
    }

    if (
      state.audioPlaybackTimer
    ) {
      clearTimeout(
        state.audioPlaybackTimer,
      );

      state.audioPlaybackTimer =
        null;
    }

    state.nextPlaybackAt = 0;
  }

  // Detects customer speech and triggers AI interruption when required.
  function handleCustomerSpeech(
    rms,
  ) {
    const now = Date.now();

    // During greeting protection: allow activity callback for no-response monitoring,
    // but suppress interruption logic (startup noise protection).
    // Use existing speech confirmation logic (RMS threshold + frame count) to distinguish noise from speech.
    const isProtected = state.greetingProtectionActive;

    if (
      rms >=
      state.SPEECH_RMS_THRESHOLD
    ) {
      state.speechFrameCount++;

      if (
        state.speechFrameCount <
        state.REQUIRED_SPEECH_FRAMES
      ) {
        return;
      }

      state.speechFrameCount =
        0;

      // Report customer activity even during greeting protection (for no-response monitoring).
      // This ensures no-response monitoring is reset by genuine customer speech.
      if (
        now -
          (
            state.lastCustomerSpeechDetectionTime ||
            0
          ) >=
        (
          state.CUSTOMER_SPEECH_COOLDOWN_MS ||
          700
        )
      ) {
        state.lastCustomerSpeechDetectionTime =
          now;

        if (onCustomerSpeech) {
          onCustomerSpeech();
        }
      }

      // During greeting protection: suppress local interruption logic (startup noise protection).
      // Genuine server-side interruptions (Gemini serverContent.interrupted) are still handled via onInterrupted callback.
      if (isProtected) {
        return;
      }

      // No interruption is required when AI is not speaking.
      if (!state.aiCurrentlySpeaking) {
        return;
      }

      if (
        now -
          state.lastInterruptionTime <
        state.INTERRUPTION_COOLDOWN_MS
      ) {
        return;
      }

      if (
        state.interruptionTriggered
      ) {
        return;
      }

      state.lastInterruptionTime =
        now;

      state.interruptionTriggered =
        true;

      state.audioGeneration++;

      state.responseGeneration =
        state.audioGeneration;

      console.log("");
      console.log(
        "=================================",
      );

      console.log(
        "CUSTOMER INTERRUPTION",
      );

      console.log(
        "RMS:",
        rms.toFixed(4),
      );

      console.log(
        "Audio generation:",
        state.audioGeneration,
      );

      console.log(
        "=================================",
      );

      clearLocalAudio();

      exotelClient.clearExotelAudio();

      setTimeout(() => {
        state.interruptionTriggered =
          false;
      }, state.INTERRUPTION_COOLDOWN_MS);

      return;
    }

    state.speechFrameCount = 0;
  }

  // Sends queued audio to Exotel.
  function processAudioQueue() {
    if (
      ws.readyState !== ws.OPEN
    ) {
      clearLocalAudio();
      return;
    }

    if (state.callFinalized) {
      clearLocalAudio();
      return;
    }

    if (
      state.audioQueue.length === 0
    ) {
      state.aiCurrentlySpeaking =
        false;

      state.audioPlaybackTimer =
        null;

      return;
    }

    state.aiCurrentlySpeaking =
      true;

    const chunk =
      state.audioQueue.shift();

    state.totalQueuedBytes -=
      chunk.length;

    exotelClient.sendOneAudioChunk(
      chunk,
    );

    state.audioPlaybackTimer =
      setTimeout(
        processAudioQueue,
        state.playbackChunkDurationMs,
      );
  }

  // Starts playback when audio is available.
  function startAudioPlayback() {
    if (
      state.audioPlaybackTimer
    ) {
      return;
    }

    if (
      state.audioQueue.length ===
      0
    ) {
      return;
    }

    processAudioQueue();
  }

  // Resamples and queues Gemini audio for Exotel playback.
  function queueAudioForExotel(
    base64Audio,
    generation,
  ) {
    if (
      !base64Audio ||
      !state.geminiAudioEnabled ||
      state.callFinalized
    ) {
      return;
    }

    if (
      generation !==
      state.audioGeneration
    ) {
      return;
    }

    if (!state.streamSid) {
      state.pendingAudio.push({
        audio: base64Audio,
        generation,
      });

      return;
    }

    if (
      ws.readyState !== ws.OPEN
    ) {
      return;
    }

    let audioBuffer;

    try {
      if (
        !state.geminiToExotelResampler
      ) {
        state.geminiToExotelResampler =
          new StreamingPcm16Resampler(
            24000,
            state.exotelSampleRate,
          );
      }

      audioBuffer =
        state.geminiToExotelResampler.process(
          base64Audio,
        );
    } catch (error) {
      console.error(
        "Failed to resample Gemini audio:",
        error,
      );

      return;
    }

    if (
      !audioBuffer ||
      audioBuffer.length === 0
    ) {
      return;
    }

    state.outputPcmBuffer =
      Buffer.concat([
        state.outputPcmBuffer,
        audioBuffer,
      ]);

    while (
      state.outputPcmBuffer.length >=
      state.chunkSize
    ) {
      const chunk =
        Buffer.from(
          state.outputPcmBuffer.subarray(
            0,
            state.chunkSize,
          ),
        );

      state.outputPcmBuffer =
        state.outputPcmBuffer.subarray(
          state.chunkSize,
        );

      state.audioQueue.push(
        chunk,
      );

      state.totalQueuedBytes +=
        chunk.length;
    }

    state.aiCurrentlySpeaking =
      true;

    startAudioPlayback();
  }

  // Sends remaining partial Gemini audio.
  function flushPartialOutputAudio() {
    if (
      !state.outputPcmBuffer ||
      state.outputPcmBuffer.length ===
        0 ||
      !state.geminiAudioEnabled ||
      state.callFinalized
    ) {
      return;
    }

    const padded =
      Buffer.alloc(
        state.chunkSize,
      );

    state.outputPcmBuffer.copy(
      padded,
      0,
      0,
      Math.min(
        state.outputPcmBuffer.length,
        state.chunkSize,
      ),
    );

    state.outputPcmBuffer =
      Buffer.alloc(0);

    state.audioQueue.push(
      padded,
    );

    state.totalQueuedBytes +=
      padded.length;

    state.aiCurrentlySpeaking =
      true;

    startAudioPlayback();
  }

  // Moves audio received before Exotel is ready into playback.
  function flushPendingAudio() {
    if (!state.streamSid) {
      return;
    }

    if (
      state.pendingAudio.length ===
      0
    ) {
      return;
    }

    const buffered =
      state.pendingAudio;

    state.pendingAudio = [];

    for (
      const item of buffered
    ) {
      if (
        item.generation ===
        state.audioGeneration
      ) {
        queueAudioForExotel(
          item.audio,
          item.generation,
        );
      }
    }

    startAudioPlayback();
  }

  return {
    StreamingPcm16Resampler,
    calculateRmsFromBase64,
    configureExotelMediaFormat,
    setInputEncoding,
    createInputAudioProcessor,
    clearLocalAudio,
    handleCustomerSpeech,
    processAudioQueue,
    startAudioPlayback,
    queueAudioForExotel,
    flushPartialOutputAudio,
    flushPendingAudio,
  };

  // Set input encoding from Exotel media_format metadata.
  // An explicitly configured EXOTEL_INPUT_ENCODING takes precedence.
  function setInputEncoding(encoding) {
    const normalized = normalizeEncoding(encoding);
    if (EXPLICIT_INPUT_ENCODING) {
      // Explicit env var overrides media_format metadata.
      state.inputEncoding = EXPLICIT_INPUT_ENCODING;
      console.log(
        "[AUDIO CODEC] Using explicitly configured input encoding:",
        EXPLICIT_INPUT_ENCODING,
        "(EXOTEL_INPUT_ENCODING env var)",
      );
    } else if (normalized) {
      state.inputEncoding = normalized;
      console.log(
        "[AUDIO CODEC] Detected input encoding from Exotel media_format:",
        normalized,
      );
    } else {
      state.inputEncoding = null;
      console.log(
        "[AUDIO CODEC] WARNING: Exotel media_format encoding is unknown or "
        + "not provided. Input audio codec cannot be determined from metadata. "
        + "Set EXOTEL_INPUT_ENCODING=pcm16|mulaw|alaw to configure explicitly.",
      );
    }
  }

  // Create an InputAudioProcessor for the input audio path.
  function createInputAudioProcessor(inputSampleRate, outputSampleRate = 16000) {
    return new InputAudioProcessor(
      inputSampleRate,
      outputSampleRate,
      state.inputEncoding || null,
    );
  }
}

// ============================================================
// INCOMING AUDIO DECODING AND RESAMPLING
// ============================================================
// Decodes Exotel incoming audio (μ-law, A-law, or PCM16) into PCM16
// and resamples to 16kHz for Gemini Live compatibility.
// Does not log base64 audio payloads or sensitive customer information.

// μ-law decode per ITU-T G.711.
function decodeMuLaw(sample) {
  sample = sample ^ 0xFF;
  const sign = (sample & 0x80) >>> 7;
  const exponent = (sample >> 4) & 0x07;
  const mantissa = sample & 0x0F;
  let decoded = ((mantissa << 3) + 0x84) << exponent;
  if (sign === 0) {
    decoded = -decoded;
  }
  return decoded;
}

// A-law decode per ITU-T G.711.
function decodeALaw(sample) {
  sample = sample ^ 0x55;
  const sign = (sample & 0x80) >>> 7;
  const exponent = (sample >> 4) & 0x07;
  const mantissa = sample & 0x0F;
  let decoded;
  if (exponent === 0) {
    decoded = (mantissa << 1) + 1;
  } else {
    decoded = ((mantissa << 1) + 33) << (exponent - 1);
  }
  if (sign === 0) {
    decoded = -decoded;
  }
  return decoded;
}

// Normalize encoding string from Exotel media_format metadata.
function normalizeEncoding(encoding) {
  if (!encoding) {
    return null;
  }
  const e = String(encoding).toLowerCase().replace(/[_-]/g, '');
  if (e === 'mulaw' || e === 'g711mulaw' || e === 'g711ulaw') {
    return 'mulaw';
  }
  if (e === 'alaw' || e === 'g711alaw' || e === 'g711alaw') {
    return 'alaw';
  }
  if (e === 'pcm16' || e === 'linear16' || e === 'l16') {
    return 'pcm16';
  }
  return null;
}

// Decodes a Buffer of Exotel audio into Int16 PCM16 samples based on encoding.
function decodeAudioBuffer(buffer, encoding) {
  const maxSamples =
    encoding === 'pcm16' ? Math.floor(buffer.length / 2) : buffer.length;
  const samples = new Int16Array(maxSamples);
  let sampleCount = 0;

  if (encoding === 'mulaw') {
    for (let i = 0; i < buffer.length; i++) {
      samples[sampleCount++] = decodeMuLaw(buffer[i]);
    }
  } else if (encoding === 'alaw') {
    for (let i = 0; i < buffer.length; i++) {
      samples[sampleCount++] = decodeALaw(buffer[i]);
    }
  } else if (encoding === 'pcm16') {
    for (let i = 0; i + 1 < buffer.length; i += 2) {
      samples[sampleCount++] = buffer.readInt16LE(i);
    }
  } else if (encoding === 'pcm16') {
    for (let i = 0; i + 1 < buffer.length; i += 2) {
      samples[sampleCount++] = buffer.readInt16LE(i);
    }
  } else {
    // Unknown encoding: cannot safely decode. Return no samples.
    // Do NOT silently assume PCM16 - corrupted audio would be sent to Gemini.
    console.error(
      "[AUDIO CODEC] Cannot decode audio: unknown encoding '"
      + encoding
      + "'. Set EXOTEL_INPUT_ENCODING=pcm16|mulaw|alaw.",
    );
    return samples.subarray(0, 0);
  }

  return samples.subarray(0, sampleCount);
}

// Processes incoming Exotel audio: decodes to PCM16, resamples to 16kHz if needed.
// Preserves chunk order (sequential processing).
class InputAudioProcessor {
  constructor(inputSampleRate, outputSampleRate, encoding) {
    this.inputSampleRate = inputSampleRate;
    this.outputSampleRate = outputSampleRate;
    this.encoding = encoding;
    this.resampler = null;

    if (inputSampleRate !== outputSampleRate) {
      this.resampler = new StreamingPcm16Resampler(
        inputSampleRate,
        outputSampleRate,
      );
    }
  }

  process(base64Audio) {
    if (!base64Audio) {
      return null;
    }

    let buffer;
    try {
      buffer = Buffer.from(base64Audio, 'base64');
    } catch {
      return null;
    }

    if (buffer.length === 0) {
      return null;
    }

    // Decode to Int16 PCM16 samples.
    const samples = decodeAudioBuffer(buffer, this.encoding);
    if (samples.length === 0) {
      return null;
    }

    // Convert Int16 samples to PCM16 Buffer.
    const pcmBuffer = Buffer.alloc(samples.length * 2);
    for (let i = 0; i < samples.length; i++) {
      pcmBuffer.writeInt16LE(samples[i], i * 2);
    }

    // Resample to output sample rate if needed.
    if (this.resampler) {
      const resampledBuffer = this.resampler.process(
        pcmBuffer.toString('base64'),
      );
      if (!resampledBuffer) {
        return null;
      }
      return resampledBuffer.toString('base64');
    }

    // No resampling needed: output is already PCM16 at target rate.
    return pcmBuffer.toString('base64');
  }

  reset() {
    if (this.resampler) {
      this.resampler.reset();
    }
  }
}

module.exports = {
  StreamingPcm16Resampler,
  createExotelAudio,
  InputAudioProcessor,
  decodeMuLaw,
  decodeALaw,
  normalizeEncoding,
  decodeAudioBuffer,
  analyzeAudioCodec,
};

// ============================================================
// AUDIO CODEC ANALYSIS
// ============================================================
// Analyzes decoded audio bytes to suggest the likely codec.
// Exotel media_format reports encoding: "base64" which is the TRANSPORT
// encoding, not the audio codec. After base64 decoding, the actual codec
// must be inferred from the byte patterns.
// Returns one of: "pcm16", "mulaw", "alaw", or "unknown".
function analyzeAudioCodec(buffer) {
  if (!buffer || buffer.length === 0) {
    return "unknown";
  }

  // PCM16: even number of bytes, check if byte pairs look like
  // reasonable 16-bit samples (not all zeros, not all 0xFF,
  // values within plausible speech range)
  if (buffer.length % 2 === 0 && buffer.length >= 4) {
    let pcm16Likely = true;
    let sampleCount = 0;
    let nonZeroCount = 0;

    for (let i = 0; i < Math.min(buffer.length, 200); i += 2) {
      const sample = buffer.readInt16LE(i);
      sampleCount++;
      if (sample !== 0) {
        nonZeroCount++;
      }
      // Reject if samples are implausibly large for 16-bit PCM speech
      if (Math.abs(sample) > 30000) {
        pcm16Likely = false;
        break;
      }
    }

    // PCM16 is likely if most samples are within reasonable range
    // and some samples are non-zero (not silence)
    if (
      pcm16Likely &&
      sampleCount > 0 &&
      nonZeroCount > sampleCount * 0.05
    ) {
      return "pcm16";
    }
  }

  // Cannot definitively determine μ-law or A-law from byte patterns alone
  // without knowing the expected encoding. μ-law and A-law bytes can look
  // like arbitrary byte values. Default to "unknown" so the caller can
  // apply the appropriate decoder or fallback behavior.
  return "unknown";
}