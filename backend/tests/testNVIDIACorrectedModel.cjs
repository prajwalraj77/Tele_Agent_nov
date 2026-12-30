require("dotenv").config({ path: require("path").resolve("backend/.env") });
const axios = require("axios");

const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_ANALYSIS_MODEL = process.env.NVIDIA_ANALYSIS_MODEL;
const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

if (!NVIDIA_API_KEY || !NVIDIA_ANALYSIS_MODEL) {
  console.error("ERROR: Missing NVIDIA_API_KEY or NVIDIA_ANALYSIS_MODEL");
  process.exit(1);
}

console.log("Model:", NVIDIA_ANALYSIS_MODEL);
console.log("Endpoint:", NVIDIA_BASE_URL + "/v1/chat/completions");
console.log("");

const prompt = `Return ONLY valid JSON: {"customerName":"Test","summary":"test","language":"English","interestStatus":"interested","callOutcome":"normal","followUpRequired":false,"callbackDate":null,"callbackTime":null,"callbackReason":null,"nextAction":null}`;

async function run() {
  const startTime = Date.now();

  try {
    const response = await axios.post(
      `${NVIDIA_BASE_URL}/chat/completions`,
      {
        model: NVIDIA_ANALYSIS_MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1,
        max_tokens: 512,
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

    console.log("HTTP Status:", response.status);
    console.log("Response Model ID:", response.data.model);
    console.log("Latency:", latencyMs, "ms");
    console.log("Response Text:", text || "(null)");
    console.log("");

    if (text) {
      try {
        const cleaned = text.trim().replace(/```(?:json)?\s*([\s\S]*?)\s*```/g, "$1").trim();
        const analysis = JSON.parse(cleaned);
        console.log("Valid JSON: YES");
        console.log("Parsed:", JSON.stringify(analysis, null, 2));
      } catch (e) {
        console.log("Valid JSON: NO -", e.message);
      }
    } else {
      console.log("Valid JSON: NO - empty response text");
    }
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    const status = error.response?.status;
    console.log("HTTP Status:", status || "N/A");
    console.log("Latency:", latencyMs, "ms");
    console.log("Error:", error.message);
    if (error.response?.data) {
      console.log("Error Detail:", JSON.stringify(error.response.data).slice(0, 500));
    }
    process.exit(1);
  }
}

run();
