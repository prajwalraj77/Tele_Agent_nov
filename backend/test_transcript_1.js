// Test script for transcript buffering tests - Part 1

const utils = require('./test_transcript_utils.js');

const tests = [
  { name: "Customer chunks complete", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro "); utils.setCustomerBuffer(utils.getCustomerBuffer() + "price "); utils.setCustomerBuffer(utils.getCustomerBuffer() + "eshtu?"); utils.flushCustomerTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[0].text === "X4 Pro price eshtu?" && utils.getCapturedTranscripts()[0].turnId === 1; console.log("Test 1 - Customer chunks complete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Agent chunks complete", fn: () => { utils.resetState(); utils.setAgentBuffer("X4 Pro price is "); utils.setAgentBuffer(utils.getAgentBuffer() + "1.2 lakhs"); utils.setAgentBuffer(utils.getAgentBuffer() + " sir"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[0].text === "X4 Pro price is 1.2 lakhs sir" && utils.getCapturedTranscripts()[0].turnId === 1; console.log("Test 2 - Agent chunks complete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Finished flag", fn: () => { utils.resetState(); utils.setCustomerBuffer("Hello"); utils.flushCustomerTranscript("completed"); utils.setAgentBuffer("Hi there"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 2 && utils.getCapturedTranscripts()[0].type === "user" && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[1].type === "assistant" && utils.getCapturedTranscripts()[1].status === "completed"; console.log("Test 3 - Finished flag:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Customer after turnComplete", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro"); utils.setCustomerBuffer(utils.getCustomerBuffer() + " price"); utils.flushCustomerTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].text === "X4 Pro price" && utils.getCapturedTranscripts()[0].status === "completed"; console.log("Test 4 - Customer after turnComplete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Missing finished", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro price"); utils.finalizeTranscripts(); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].text === "X4 Pro price" && utils.getCapturedTranscripts()[0].status === "incomplete"; console.log("Test 5 - Missing finished:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Interrupted agent", fn: () => { utils.resetState(); utils.setAgentBuffer("X4 Pro price is 1.2"); utils.flushAgentTranscript("interrupted"); utils.resetAgentFlushed(); utils.setAgentBuffer("X4 Pro price is 1.2 lakhs sir"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 2 && utils.getCapturedTranscripts()[0].status === "interrupted" && utils.getCapturedTranscripts()[0].text === "X4 Pro price is 1.2" && utils.getCapturedTranscripts()[1].status === "completed" && utils.getCapturedTranscripts()[1].text === "X4 Pro price is 1.2 lakhs sir"; console.log("Test 6 - Interrupted agent:", result ? "PASS" : "FAIL"); return result; } },
];

console.log("Running transcript buffering tests...\n");

let passed = 0;
let failed = 0;

for (const test of tests) {
  try {
    if (test.fn()) passed++;
    else failed++;
  } catch (e) {
    console.log(`Test ${test.name}: FAIL - ${e.message}`);
    failed++;
  }
}

console.log(`\n${passed}/${tests.length} tests passed`);
if (failed > 0) {
  console.log(`${failed} tests failed`);
  process.exit(1);
}