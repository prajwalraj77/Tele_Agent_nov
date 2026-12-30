require("dotenv").config({ path: require("path").resolve("backend/.env") });
const { GoogleGenAI } = require("@google/genai");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const geminiClient = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

const prompt = `Return ONLY valid JSON: {"customerName":"Test","summary":"test","language":"English","interestStatus":"interested","callOutcome":"normal","followUpRequired":false,"callbackDate":null,"callbackTime":null,"callbackReason":null,"nextAction":null}`;

async function testGemini(model, timeoutMs) {
  const startTime = Date.now();
  try {
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error("timeout")), timeoutMs);
    });
    const response = await Promise.race([
      geminiClient.models.generateContent({ model, contents: prompt }),
      timeoutPromise,
    ]);
    const latencyMs = Date.now() - startTime;
    const text = response.text || "";
    console.log(`Model: ${model}`);
    console.log(`  HTTP: 200 (Gemini SDK)`);
    console.log(`  Latency: ${latencyMs}ms`);
    console.log(`  Response: ${text.substring(0, 200)}`);
    try {
      JSON.parse(text);
      console.log(`  Valid JSON: YES`);
    } catch (e) {
      console.log(`  Valid JSON: NO - ${e.message}`);
    }
    return { model, success: true, latencyMs, text };
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    const status = error.response?.status;
    const code = error?.code;
    const message = error?.message || "";
    console.log(`Model: ${model}`);
    console.log(`  HTTP: ${status || "N/A"}`);
    console.log(`  Code: ${code || "N/A"}`);
    console.log(`  Latency: ${latencyMs}ms`);
    console.log(`  Error: ${message}`);
    return { model, success: false, latencyMs, error: message, status, code };
  }
}

async function main() {
  console.log("Testing Gemini models directly...\n");
  await testGemini("gemini-3.8-flash", 15000);
  console.log("");
  await testGemini("gemini-3.6-flash", 15000);
  console.log("");
  await testGemini("gemini-3.5-flash-lite", 15000);
}
main();
