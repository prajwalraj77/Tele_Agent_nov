// Test script for transcript buffering tests - Part 1

const utils = require('./test_transcript_utils.js');

const tests = [
  { name: "Customer chunks complete", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro "); utils.setCustomerBuffer(utils.getCustomerBuffer() + "price "); utils.setCustomerBuffer(utils.getCustomerBuffer() + "eshtu?"); utils.flushCustomerTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[0].text === "X4 Pro price eshtu?" && utils.getCapturedTranscripts()[0].turnId === 1; console.log("Test 1 - Customer chunks complete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Agent chunks complete", fn: () => { utils.resetState(); utils.setAgentBuffer("X4 Pro price is "); utils.setAgentBuffer(utils.getAgentBuffer() + "1.2 lakhs"); utils.setAgentBuffer(utils.getAgentBuffer() + " sir"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[0].text === "X4 Pro price is 1.2 lakhs sir" && utils.getCapturedTranscripts()[0].turnId === 1; console.log("Test 2 - Agent chunks complete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Finished flag", fn: () => { utils.resetState(); utils.setCustomerBuffer("Hello"); utils.flushCustomerTranscript("completed"); utils.setAgentBuffer("Hi there"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 2 && utils.getCapturedTranscripts()[0].type === "user" && utils.getCapturedTranscripts()[0].status === "completed" && utils.getCapturedTranscripts()[1].type === "assistant" && utils.getCapturedTranscripts()[1].status === "completed"; console.log("Test 3 - Finished flag:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Customer after turnComplete", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro"); utils.setCustomerBuffer(utils.getCustomerBuffer() + " price"); utils.flushCustomerTranscript("completed"); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].text === "X4 Pro price" && utils.getCapturedTranscripts()[0].status === "completed"; console.log("Test 4 - Customer after turnComplete:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Missing finished", fn: () => { utils.resetState(); utils.setCustomerBuffer("X4 Pro price"); utils.finalizeTranscripts(); const result = utils.getCapturedTranscripts().length === 1 && utils.getCapturedTranscripts()[0].text === "X4 Pro price" && utils.getCapturedTranscripts()[0].status === "incomplete"; console.log("Test 5 - Missing finished:", result ? "PASS" : "FAIL"); return result; } },
  { name: "Interrupted agent", fn: () => { utils.resetState(); utils.setAgentBuffer("X4 Pro price is 1.2"); utils.flushAgentTranscript("interrupted"); utils.resetAgentFlushed(); utils.setAgentBuffer("X4 Pro price is 1.2 lakhs sir"); utils.flushAgentTranscript("completed"); const result = utils.getCapturedTranscripts().length === 2 && utils.getCapturedTranscripts()[0].status === "interrupted" && utils.getCapturedTranscripts()[0].text === "X4 Pro price is 1.2" && utils.getCapturedTranscripts()[1].status === "completed" && utils.getCapturedTranscripts()[1].text === "X4 Pro price is 1.2 lakhs sir"; console.log("Test 6 - Interrupted agent:", result ? "PASS" : "FAIL"); return result; } },
  
  // ============ NEW REGRESSION TESTS ============
  
  { name: "eventSequence consecutive values", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); utils.flushCustomerTranscript("completed"); 
    utils.resetCustomerFlushed();
    utils.setAgentBuffer("Hi"); utils.flushAgentTranscript("completed"); 
    utils.resetAgentFlushed();
    utils.setCustomerBuffer("How are you"); utils.flushCustomerTranscript("completed");
    const transcripts = utils.getCapturedTranscripts();
    const seq = transcripts.map(t => t.eventSequence);
    const consecutive = seq.every((v, i) => i === 0 || v === seq[i-1] + 1);
    const result = consecutive && seq[0] === 1 && seq[1] === 2 && seq[2] === 3;
    console.log("Test 7 - eventSequence consecutive:", result ? "PASS" : "FAIL", "seq:", seq);
    return result; 
  }},
  
  { name: "turnComplete does not flush agent buffer", fn: () => { 
    utils.resetState(); 
    utils.setAgentBuffer("X4 Pro price is "); 
    utils.setAgentBuffer(utils.getAgentBuffer() + "1.2 lakhs sir");
    utils.flushAgentTranscript("completed");
    const transcripts = utils.getCapturedTranscripts();
    const result = transcripts.length === 1 && 
      transcripts[0].status === "completed" && 
      transcripts[0].text === "X4 Pro price is 1.2 lakhs sir" &&
      transcripts[0].turnId === 1;
    console.log("Test 8 - turnComplete no flush:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "turnComplete then finished creates single completed transcript", fn: () => { 
    utils.resetState(); 
    utils.setAgentBuffer("Hello"); 
    utils.setAgentBuffer(utils.getAgentBuffer() + " world");
    utils.flushAgentTranscript("completed");
    const transcripts = utils.getCapturedTranscripts();
    const result = transcripts.length === 1 && 
      transcripts[0].status === "completed" && 
      transcripts[0].text === "Hello world" &&
      transcripts[0].turnId === 1;
    console.log("Test 9 - turnComplete then finished single:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "finalizeTranscripts idempotent - close then onclose", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    utils.setAgentBuffer("Hi there");
    utils.finalizeTranscripts();
    utils.finalizeTranscripts();
    const transcripts = utils.getCapturedTranscripts();
    const result = transcripts.length === 2 && 
      transcripts[0].text === "Hello" && 
      transcripts[1].text === "Hi there" &&
      transcripts[0].status === "incomplete" &&
      transcripts[1].status === "incomplete";
    console.log("Test 10 - finalize idempotent:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "late messages after sessionClosed are ignored", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    utils.flushCustomerTranscript("completed");
    utils.finalizeTranscripts();
    utils.setCustomerBuffer("Late message");
    utils.flushCustomerTranscript("completed");
    const transcripts = utils.getCapturedTranscripts();
    const result = transcripts.length === 1 && 
      transcripts[0].text === "Hello";
    console.log("Test 11 - late messages ignored:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "agent interrupted preserves customer buffer", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Customer says hello"); 
    utils.setAgentBuffer("Agent starts responding");
    utils.flushAgentTranscript("interrupted");
    utils.setCustomerBuffer(utils.getCustomerBuffer() + " and more");
    utils.flushCustomerTranscript("completed");
    const transcripts = utils.getCapturedTranscripts();
    const result = transcripts.length === 2 && 
      transcripts[0].text === "Agent starts responding" && transcripts[0].status === "interrupted" &&
      transcripts[1].text === "Customer says hello and more" && transcripts[1].status === "completed";
    console.log("Test 12 - interrupted preserves customer:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "sessionClosed prevents duplicate flush", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    utils.finalizeTranscripts();
    utils.setCustomerBuffer("Hello again");
    const turnId = utils.flushCustomerTranscript("completed");
    const result = turnId === null && utils.getCapturedTranscripts().length === 1;
    console.log("Test 13 - sessionClosed prevents flush:", result ? "PASS" : "FAIL");
    return result; 
  }},
  
  // ============ ERROR HANDLER REGRESSION TESTS ============
  
  { name: "onerror finalizes transcripts on established session", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Customer said hello"); 
    utils.setAgentBuffer("Agent was responding");
    
    // Simulate session ready (opened + readySettled)
    utils.simulateSessionReady();
    
    // Trigger error handler
    utils.simulateErrorHandler();
    
    const transcripts = utils.getCapturedTranscripts();
    const result = utils.getClosed() === true && 
      utils.getOpened() === false &&
      transcripts.length === 2 &&
      transcripts[0].status === "incomplete" &&
      transcripts[0].text === "Customer said hello" &&
      transcripts[1].status === "incomplete" &&
      transcripts[1].text === "Agent was responding";
    console.log("Test 14 - onerror finalizes transcripts:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
  
  { name: "onerror does not finalize pre-ready session", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Customer said hello"); 
    
    // Session NOT ready (readySettled = false)
    // Error handler should not finalize
    utils.simulateErrorHandler();
    
    const transcripts = utils.getCapturedTranscripts();
    const result = utils.getClosed() === false && 
      transcripts.length === 0;
    console.log("Test 15 - onerror pre-ready no finalize:", result ? "PASS" : "FAIL");
    return result; 
  }},
  
  { name: "onerror then onclose idempotent - no duplicate transcripts", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    utils.setAgentBuffer("Hi there");
    
    utils.simulateSessionReady();
    
    // First: onerror finalizes
    utils.simulateErrorHandler();
    const afterError = utils.getCapturedTranscripts().length;
    
    // Then: onclose also calls finalizeTranscripts (should be no-op)
    utils.simulateSessionClose();
    const afterClose = utils.getCapturedTranscripts().length;
    
    const result = afterError === 2 && afterClose === 2;
    console.log("Test 16 - onerror then onclose idempotent:", result ? "PASS" : "FAIL", "afterError:", afterError, "afterClose:", afterClose);
    return result; 
  }},
  
  { name: "duplicate onerror calls do not re-finalize", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    
    utils.simulateSessionReady();
    
    // First error
    utils.simulateErrorHandler();
    const afterFirst = utils.getCapturedTranscripts().length;
    
    // Second error (should be no-op due to closed guard)
    utils.simulateErrorHandler();
    const afterSecond = utils.getCapturedTranscripts().length;
    
    const result = afterFirst === 1 && afterSecond === 1 && utils.getClosed() === true;
    console.log("Test 17 - duplicate onerror idempotent:", result ? "PASS" : "FAIL");
    return result; 
  }},
  
  { name: "messages after onerror are ignored", fn: () => { 
    utils.resetState(); 
    utils.setCustomerBuffer("Hello"); 
    utils.flushCustomerTranscript("completed");
    utils.simulateSessionReady();
    utils.simulateErrorHandler(); // Sets closed = true
    
    // Try to add more transcript after error (simulates onmessage)
    const accepted = utils.simulateCustomerMessage("Late message");
    utils.flushCustomerTranscript("completed");
    
    const transcripts = utils.getCapturedTranscripts();
    const result = !accepted && transcripts.length === 1 && 
      transcripts[0].text === "Hello";
    console.log("Test 18 - messages after onerror ignored:", result ? "PASS" : "FAIL", transcripts);
    return result; 
  }},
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
