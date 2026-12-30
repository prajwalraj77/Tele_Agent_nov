require("dotenv").config({ path: require("path").resolve("backend/.env") });
const axios = require("axios");
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

const prompt = `You are a STRICT call analysis system for Tejo EV. Analyze ONLY the CURRENT phone conversation. Return ONLY valid JSON with fields: customerName, summary, language, interestStatus, callOutcome, followUpRequired, callbackDate, callbackTime, callbackReason, nextAction.

CONVERSATION:
Customer: Hello, I want to know about Tejo EV E4 Pro.
AI Sales Assistant: E4 Pro has 450 km range and 8.5 kWh battery.
Customer: Range eshtu? Price eshtu?
AI Sales Assistant: Range is 450 km. Price starts at 2,59,999 rupees.
Customer: Ok, I will visit showroom tomorrow.`;

async function testModel(modelId) {
  const axiosInstance = axios.create({ baseURL: NVIDIA_BASE_URL, timeout: 30000 });
  try {
    const start = Date.now();
    const response = await axiosInstance.post(
      "/chat/completions",
      {
        model: modelId,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1,
        max_tokens: 2048,
      },
      {
        headers: {
          Authorization: "Bearer " + NVIDIA_API_KEY,
          "Content-Type": "application/json",
        },
      }
    );
    const latency = Date.now() - start;
    const text = response.data.choices?.[0]?.message?.content;
    console.log("===", modelId, "===");
    console.log("Latency:", latency, "ms");
    console.log("HTTP:", response.status);
    console.log("Response:", text);
    try {
      const cleaned = text.trim().replace(/```(?:json)?\s*([\s\S]*?)\s*```/g, "$1").trim();
      const parsed = JSON.parse(cleaned);
      console.log("Valid JSON: YES");
      console.log("Parsed:", JSON.stringify(parsed, null, 2));
    } catch (e) {
      console.log("Valid JSON: NO -", e.message);
    }
  } catch (e) {
    console.log(
      "FAILED:",
      modelId,
      "| HTTP",
      e.response?.status,
      "|",
      e.message,
    );
  }
}

(async () => {
  await testModel("nvidia/nemotron-3.5-lightning-30b-a3b");
  console.log("");
  await testModel("nvidia/nemotron-3.5-super-vl-120b-a12b");
})();
