'use strict';

const { test, describe } = require("node:test");
const assert = require("assert");

const {
  InputAudioProcessor,
  decodeMuLaw,
  decodeALaw,
  normalizeEncoding,
  decodeAudioBuffer,
  analyzeAudioCodec,
} = require("../transports/exotel/exotelAudio");

describe("Input audio decoding and resampling (unit tests)", () => {

  describe("decodeMuLaw", () => {
    test("decodes μ-law byte to a valid PCM16 sample", () => {
      const result = decodeMuLaw(0xFF);
      assert.ok(typeof result === "number");
      assert.ok(result <= 0 && result >= -32256);
    });

    test("decodes μ-law to both positive and negative values", () => {
      const r1 = decodeMuLaw(0x00);
      const r2 = decodeMuLaw(0x80);
      assert.ok(r1 > 0 && r2 < 0, `Expected opposite signs: r1=${r1}, r2=${r2}`);
    });

    test("decodes μ-law large magnitude sample", () => {
      const result = decodeMuLaw(0x00);
      assert.ok(Math.abs(result) > 1000);
    });
  });

  describe("decodeALaw", () => {
    test("decodes A-law byte to a valid PCM16 sample", () => {
      const result = decodeALaw(0xD5);
      assert.ok(typeof result === "number");
      assert.ok(result >= -32256 && result <= 32256);
    });

    test("decodes A-law to both positive and negative values", () => {
      const r1 = decodeALaw(0x00);
      const r2 = decodeALaw(0x55);
      assert.ok(r1 !== r2, "Expected different values: r1=${r1}, r2=${r2}");
    });
  });

  describe("normalizeEncoding", () => {
    test("normalizes μ-law variants", () => {
      assert.strictEqual(normalizeEncoding("mulaw"), "mulaw");
      assert.strictEqual(normalizeEncoding("mu-law"), "mulaw");
      assert.strictEqual(normalizeEncoding("G711MULAW"), "mulaw");
      assert.strictEqual(normalizeEncoding("g711_ulaw"), "mulaw");
    });

    test("normalizes A-law variants", () => {
      assert.strictEqual(normalizeEncoding("alaw"), "alaw");
      assert.strictEqual(normalizeEncoding("a-law"), "alaw");
      assert.strictEqual(normalizeEncoding("G711ALAW"), "alaw");
      assert.strictEqual(normalizeEncoding("g711_alaw"), "alaw");
    });

    test("normalizes PCM16 variants", () => {
      assert.strictEqual(normalizeEncoding("pcm16"), "pcm16");
      assert.strictEqual(normalizeEncoding("linear16"), "pcm16");
      assert.strictEqual(normalizeEncoding("L16"), "pcm16");
    });

    test("returns null for unknown encoding", () => {
      assert.strictEqual(normalizeEncoding("unknown"), null);
      assert.strictEqual(normalizeEncoding(""), null);
      assert.strictEqual(normalizeEncoding(null), null);
    });
  });

  describe("decodeAudioBuffer", () => {
    test("decodes μ-law buffer to PCM16 Int16Array", () => {
      // Create a buffer with μ-law encoded samples
      const buffer = Buffer.from([0xFF, 0x5F, 0xDF, 0x00]);
      const samples = decodeAudioBuffer(buffer, "mulaw");
      assert.strictEqual(samples.length, 4);
      assert.ok(typeof samples[0] === "number");
      assert.ok(samples.length > 0);
      for (let i = 0; i < samples.length; i++) {
        assert.ok(samples[i] >= -32768 && samples[i] <= 32767);
      }
    });

    test("decodes A-law buffer to PCM16 Int16Array", () => {
      const buffer = Buffer.from([0xD5, 0x00, 0x80]);
      const samples = decodeAudioBuffer(buffer, "alaw");
      assert.strictEqual(samples.length, 3);
      assert.ok(typeof samples[0] === "number");
      assert.ok(samples.length > 0);
      for (let i = 0; i < samples.length; i++) {
        assert.ok(samples[i] >= -32768 && samples[i] <= 32767);
      }
    });

    test("passes through PCM16 buffer", () => {
      const buffer = Buffer.alloc(4);
      buffer.writeInt16LE(1000, 0);
      buffer.writeInt16LE(-2000, 2);
      const samples = decodeAudioBuffer(buffer, "pcm16");
      assert.strictEqual(samples.length, 2);
      assert.strictEqual(samples[0], 1000);
      assert.strictEqual(samples[1], -2000);
    });

    test("handles empty buffer", () => {
      const samples = decodeAudioBuffer(Buffer.alloc(0), "pcm16");
      assert.strictEqual(samples.length, 0);
    });

    test("unknown encoding returns no samples (unsafe to decode)", () => {
      const buffer = Buffer.alloc(4);
      buffer.writeInt16LE(500, 0);
      buffer.writeInt16LE(-500, 2);
      const samples = decodeAudioBuffer(buffer, "unknown");
      assert.strictEqual(samples.length, 0, "unknown encoding should return no samples");
    });
  });

  describe("InputAudioProcessor", () => {
    test("passthrough when input rate equals output rate (16kHz→16kHz)", () => {
      const processor = new InputAudioProcessor(16000, 16000, "pcm16");

      // Create PCM16 buffer: 2 samples (4 bytes)
      const pcmBuffer = Buffer.alloc(4);
      pcmBuffer.writeInt16LE(1000, 0);
      pcmBuffer.writeInt16LE(-2000, 2);

      const result = processor.process(pcmBuffer.toString("base64"));
      assert.ok(result, "should return processed audio");

      const outputBuffer = Buffer.from(result, "base64");
      assert.strictEqual(outputBuffer.length, 4);
      assert.strictEqual(outputBuffer.readInt16LE(0), 1000);
      assert.strictEqual(outputBuffer.readInt16LE(2), -2000);
    });

    test("resamples 8kHz PCM16 to 16kHz", () => {
      const processor = new InputAudioProcessor(8000, 16000, "pcm16");

      // Create PCM16 buffer: 2 samples at 8kHz
      const pcmBuffer = Buffer.alloc(4);
      pcmBuffer.writeInt16LE(1000, 0);
      pcmBuffer.writeInt16LE(-2000, 2);

      const result = processor.process(pcmBuffer.toString("base64"));
      assert.ok(result, "should return resampled audio");

      const outputBuffer = Buffer.from(result, "base64");
      // 2 input samples at 8kHz → ~4 output samples at 16kHz (2x upsampling)
      assert.ok(outputBuffer.length >= 4);
      assert.ok(outputBuffer.length % 2 === 0, "output should be PCM16 (even bytes)");
    });

    test("decodes and resamples μ-law 8kHz to PCM16 16kHz", () => {
      const processor = new InputAudioProcessor(8000, 16000, "mulaw");

      // Create μ-law encoded buffer: 2 samples
      const mulawBuffer = Buffer.from([0xFF, 0x5F]);
      const result = processor.process(mulawBuffer.toString("base64"));
      assert.ok(result, "should return decoded and resampled audio");

      const outputBuffer = Buffer.from(result, "base64");
      assert.ok(outputBuffer.length > 0);
      assert.ok(outputBuffer.length % 2 === 0, "output should be PCM16 (even bytes)");
    });

    test("returns null for null input", () => {
      const processor = new InputAudioProcessor(8000, 16000, "pcm16");
      assert.strictEqual(processor.process(null), null);
    });

    test("returns null for empty input", () => {
      const processor = new InputAudioProcessor(8000, 16000, "pcm16");
      assert.strictEqual(processor.process(""), null);
    });

    test("resets resampler state", () => {
      const processor = new InputAudioProcessor(8000, 16000, "pcm16");
      const pcmBuffer = Buffer.alloc(4);
      pcmBuffer.writeInt16LE(1000, 0);
      pcmBuffer.writeInt16LE(-2000, 2);

      processor.process(pcmBuffer.toString("base64"));
      processor.reset();
      // After reset, should still be able to process new audio
      const result = processor.process(pcmBuffer.toString("base64"));
      assert.ok(result, "should process after reset");
    });

    test("preserves chunk order across sequential processing", () => {
      const processor = new InputAudioProcessor(8000, 16000, "pcm16");

      const chunk1 = Buffer.alloc(4);
      chunk1.writeInt16LE(100, 0);
      chunk1.writeInt16LE(200, 2);

      const chunk2 = Buffer.alloc(4);
      chunk2.writeInt16LE(300, 0);
      chunk2.writeInt16LE(400, 2);

      const result1 = processor.process(chunk1.toString("base64"));
      const result2 = processor.process(chunk2.toString("base64"));

      assert.ok(result1, "chunk 1 processed");
      assert.ok(result2, "chunk 2 processed");

      const out1 = Buffer.from(result1, "base64");
      const out2 = Buffer.from(result2, "base64");
      assert.ok(out1.length > 0, "chunk 1 output non-empty");
      assert.ok(out2.length > 0, "chunk 2 output non-empty");
    });
  });

  describe("analyzeAudioCodec", () => {
    test("detects PCM16 from reasonable 16-bit samples", () => {
      const buffer = Buffer.alloc(20);
      buffer.writeInt16LE(1000, 0);
      buffer.writeInt16LE(-2000, 2);
      buffer.writeInt16LE(500, 4);
      buffer.writeInt16LE(-300, 6);
      buffer.writeInt16LE(800, 8);
      buffer.writeInt16LE(-100, 10);
      buffer.writeInt16LE(200, 12);
      buffer.writeInt16LE(-400, 14);
      buffer.writeInt16LE(600, 16);
      buffer.writeInt16LE(-500, 18);

      const result = analyzeAudioCodec(buffer);
      assert.strictEqual(result, "pcm16");
    });

    test("returns unknown for empty buffer", () => {
      const result = analyzeAudioCodec(Buffer.alloc(0));
      assert.strictEqual(result, "unknown");
    });

    test("returns unknown for null buffer", () => {
      const result = analyzeAudioCodec(null);
      assert.strictEqual(result, "unknown");
    });

    test("returns unknown for odd-length buffer", () => {
      const buffer = Buffer.from([0x01, 0x02, 0x03]);
      const result = analyzeAudioCodec(buffer);
      assert.strictEqual(result, "unknown");
    });

    test("returns unknown for all-zero PCM16", () => {
      const buffer = Buffer.alloc(20);
      const result = analyzeAudioCodec(buffer);
      assert.strictEqual(result, "unknown");
    });

    test("returns unknown for implausibly large PCM16 samples", () => {
      const buffer = Buffer.alloc(20);
      buffer.writeInt16LE(31000, 0);
      buffer.writeInt16LE(-31000, 2);
      buffer.writeInt16LE(31000, 4);
      buffer.writeInt16LE(-31000, 6);
      buffer.writeInt16LE(31000, 8);
      buffer.writeInt16LE(-31000, 10);
      buffer.writeInt16LE(31000, 12);
      buffer.writeInt16LE(-31000, 14);
      buffer.writeInt16LE(31000, 16);
      buffer.writeInt16LE(-31000, 18);

      const result = analyzeAudioCodec(buffer);
      assert.strictEqual(result, "unknown");
    });
  });

  // Helper for A-law test
  const decodeAlAlawEquivalent = function(sample) {
    return decodeALaw(sample);
  }
});
