require("dotenv").config({ path: require("path").resolve("backend/.env") });
const axios = require("axios");

const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_ANALYSIS_MODEL = process.env.NVIDIA_ANALYSIS_MODEL;
const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

if (!NVIDIA_API_KEY || !NVIDIA_ANALYSIS_MODEL) {
  console.error("ERROR: Missing NVIDIA_API_KEY or NVIDIA_ANALYSIS_MODEL");
  process.exit(1);
}

// ====================================================================
// 6 SYNTHETIC TRANSCRIPTS
// ====================================================================
const TRANSCRIPTS = [
  {
    id: "T1",
    name: "Kannada customer interested in scooter",
    conversation: [
      { type: "user", text: "Namaskara, Tejo EV range eshtu?" },
      { type: "assistant", text: "Tejo EV range is 120 kilometers on a single charge." },
      { type: "user", text: "Price eshtu? Test ride madabahude?" },
      { type: "assistant", text: "Price starts at 95,000 rupees. Yes, test rides are available at our showroom." },
      { type: "user", text: "Nanna nimma nanna numberge shukravara kale kiri. Callback maadthiri." },
    ],
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true },
  },
  {
    id: "T2",
    name: "Kannada customer rejecting all models",
    conversation: [
      { type: "assistant", text: "Hello, this is Tejo EV calling about our electric scooters." },
      { type: "user", text: "I am not interested. Please don't call me again." },
      { type: "assistant", text: "Understood. I will remove your number from our contact list." },
    ],
    expected: { interestStatus: "not_interested", callOutcome: "not_interested", followUpRequired: false },
  },
  {
    id: "T3",
    name: "Kannada customer explicitly requesting callback",
    conversation: [
      { type: "user", text: "Namaskara, Tejo EV price eshtu?" },
      { type: "assistant", text: "Price starts at 95,000 rupees." },
      { type: "user", text: "Tomorrow call me back with discount details." },
      { type: "assistant", text: "Understood. I will schedule a callback for tomorrow." },
    ],
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true },
  },
  {
    id: "T4",
    name: "Hindi customer interested in scooter",
    conversation: [
      { type: "user", text: "Namaste, Tejo EV ki range kya hai?" },
      { type: "assistant", text: "Tejo EV ki range 120 kilometer hai single charge pe." },
      { type: "user", text: "Aur price kya hai? Test ride available hai?" },
      { type: "assistant", text: "Price 95,000 rupees se start hai. Haan, test ride available hai hamare showroom pe." },
      { type: "user", text: "Main kal call karunga discount ke liye." },
    ],
    expected: { interestStatus: "interested", callOutcome: "callback_requested", followUpRequired: true },
  },
  {
    id: "T5",
    name: "Mixed Kannada-English conversation",
    conversation: [
      { type: "user", text: "Hello, I want to know about Tejo EV E4 Pro." },
      { type: "assistant", text: "E4 Pro has 450 km range and 8.5 kWh battery." },
      { type: "user", text: "Range eshtu? Price eshtu?" },
      { type: "assistant", text: "Range is 450 km. Price starts at 2,59,999 rupees." },
      { type: "user", text: "Ok, I will visit showroom tomorrow." },
    ],
    expected: { interestStatus: "interested", callOutcome: "normal", followUpRequired: false },
  },
  {
    id: "T6",
    name: "Kannada conversation with ambiguous responses",
    conversation: [
      { type: "user", text: "Hello?" },
      { type: "assistant", text: "Hello, this is Tejo EV. How can I help you?" },
      { type: "user", text: "Hmm..." },
      { type: "assistant", text: "Are you interested in electric scooters?" },
      { type: "user", text: "Maybe later." },
    ],
    expected: { interestStatus: "uncertain", callOutcome: "normal", followUpRequired: false },
  },
];

const REQUIRED_FIELDS = [
  "customerName", "summary", "language", "interestStatus",
  "callOutcome", "followUpRequired", "callbackDate", "callbackTime",
  "callbackReason", "nextAction",
];

function validateAnalysis(analysis, transcript) {
  const errors = [];
  for (const field of REQUIRED_FIELDS) {
    if (!(field in analysis)) errors.push(`Missing: ${field}`);
  }
  if (typeof analysis.summary !== "string") errors.push("summary not string");
  if (typeof analysis.followUpRequired !== "boolean") errors.push("followUpRequired not boolean");
  if (analysis.interestStatus !== transcript.expected.interestStatus) {
    errors.push(`Interest: expected ${transcript.expected.interestStatus}, got ${analysis.interestStatus}`);
  }
  if (analysis.callOutcome !== transcript.expected.callOutcome) {
    errors.push(`Outcome: expected ${transcript.expected.callOutcome}, got ${analysis.callOutcome}`);
  }
  if (analysis.followUpRequired !== transcript.expected.followUpRequired) {
    errors.push(`Follow-up: expected ${transcript.expected.followUpRequired}, got ${analysis.followUpRequired}`);
  }
  return errors;
}

async function callNVIDIA(transcript, roundNum) {
  const conversationText = transcript.conversation
    .map(m => `${m.type === "user" ? "Customer" : "AI"}: ${m.text}`)
    .join("\n");

  const prompt = `You are a STRICT call analysis system for Tejo EV. Analyze ONLY the CURRENT phone conversation. Return ONLY valid JSON with fields: customerName, summary, language, interestStatus, callOutcome, followUpRequired, callbackDate, callbackTime, callbackReason, nextAction.

CONVERSATION:
${conversationText}`;

  const startTime = Date.now();
  try {
    const response = await axios.post(
      `${NVIDIA_BASE_URL}/chat/completions`,
      {
        model: NVIDIA_ANALYSIS_MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1,
        max_tokens: 2048,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      },
      {
        headers: {
          Authorization: `Bearer ${NVIDIA_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 60000,
      }
    );

    const latencyMs = Date.now() - startTime;
    const text = response.data.choices?.[0]?.message?.content;

    let analysis = null;
    let validJson = false;
    let parseError = null;
    let validationErrors = [];

    if (text) {
      try {
        const cleaned = text.trim().replace(/```(?:json)?\s*([\s\S]*?)\s*```/g, "$1").trim();
        analysis = JSON.parse(cleaned);
        validJson = true;
        validationErrors = validateAnalysis(analysis, transcript);
      } catch (e) {
        parseError = e.message;
      }
    }

    return {
      transcriptId: transcript.id,
      transcriptName: transcript.name,
      round: roundNum,
      httpStatus: response.status,
      latencyMs,
      validJson,
      parseError,
      validationErrors,
      analysis,
      success: response.status === 200 && validJson && validationErrors.length === 0,
    };
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    return {
      transcriptId: transcript.id,
      transcriptName: transcript.name,
      round: roundNum,
      httpStatus: error.response?.status || null,
      latencyMs,
      validJson: false,
      parseError: error.message,
      validationErrors: [error.message],
      analysis: null,
      success: false,
    };
  }
}

async function main() {
  console.log("=".repeat(70));
  console.log("NVIDIA MODEL TEST: nvidia/nemotron-3.5-lightning-30b-a3b");
  console.log("6 transcripts x 5 rounds = 30 attempts");
  console.log("=".repeat(70));
  console.log("");

  const allResults = [];

  for (const transcript of TRANSCRIPTS) {
    for (let round = 1; round <= 5; round++) {
      const result = await callNVIDIA(transcript, round);
      allResults.push(result);

      const status = result.success ? "SUCCESS" : "FAILED";
      const httpStatus = result.httpStatus || "N/A";
      console.log(
        `  ${transcript.id} | Round ${round} | ${status} | HTTP ${httpStatus} | ${result.latencyMs}ms | ValidJSON: ${result.validJson} | ${result.validationErrors.length} errors`
      );

      // Small delay between requests to avoid rate limiting
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  // Summary
  console.log("");
  console.log("=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));

  const total = allResults.length;
  const successful = allResults.filter(r => r.success).length;
  const failed = total - successful;
  const validJsonCount = allResults.filter(r => r.validJson).length;
  const avgLatency = allResults.reduce((sum, r) => sum + r.latencyMs, 0) / total;
  const maxLatency = Math.max(...allResults.map(r => r.latencyMs));
  const minLatency = Math.min(...allResults.map(r => r.latencyMs));

  console.log(`Total attempts: ${total}`);
  console.log(`Successful: ${successful}`);
  console.log(`Failed: ${failed}`);
  console.log(`Valid JSON: ${validJsonCount}`);
  console.log(`Latency - Avg: ${avgLatency.toFixed(0)}ms, Min: ${minLatency}ms, Max: ${maxLatency}ms`);
  console.log("");

  // Per-transcript breakdown
  for (const transcript of TRANSCRIPTS) {
    const tResults = allResults.filter(r => r.transcriptId === transcript.id);
    const tSuccess = tResults.filter(r => r.success).length;
    console.log(`  ${transcript.id} (${transcript.name}): ${tSuccess}/${tResults.length} successful`);
  }

  console.log("");
  console.log("NVIDIA MODEL TEST COMPLETE");
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
