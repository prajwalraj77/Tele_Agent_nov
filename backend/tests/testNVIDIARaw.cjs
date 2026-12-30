require("dotenv").config({ path: require("path").resolve("backend/.env") });
const axios = require("axios");

const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_ANALYSIS_MODEL = process.env.NVIDIA_ANALYSIS_MODEL;
const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

const prompt = `You are a STRICT call analysis system for Tejo EV. Analyze ONLY the CURRENT phone conversation. Return ONLY valid JSON with fields: customerName, summary, language, interestStatus, callOutcome, followUpRequired, callbackDate, callbackTime, callbackReason, nextAction.

CONVERSATION:
Customer: Namaskara, Tejo EV range eshtu?
AI Sales Assistant: Tejo EV range is 120 kilometers on a single charge.
Customer: Price eshtu? Test ride madabahude?
AI Sales Assistant: Price starts at 95,000 rupees. Yes, test rides are available at our showroom.
Customer: Nanna nimma nanna numberge shukravara kale kiri. Callback maadthiri.`;

async function run() {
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
    console.log("HTTP:", response.status);
    console.log("Latency:", latencyMs, "ms");
    console.log("Response:", text);
  } catch (error) {
    console.log("Error:", error.message);
    if (error.response?.data) console.log("Detail:", JSON.stringify(error.response.data).slice(0, 300));
  }
}
run();
