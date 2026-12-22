/**
 * Mock tests for the Day 12 Gemini API Integration Foundation.
 * This runs locally without requiring a real API key.
 */
const { analyzeCode, initializeClient, clearClient } = require('../src/services/aiService');

console.log('====================================================');
console.log('=== STARTING DAY 12 AI SERVICE TESTS (MOCKED)    ===');
console.log('====================================================\n');

let passedTests = 0;
let totalTests = 5;

// Mock the process.env
const originalEnv = process.env;

const runTests = async () => {
  // Test 1: Missing API Key Configuration Error
  try {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;
    clearClient();
    
    initializeClient();
    console.error('❌ Test 1 Failed: Should have thrown an error for missing API key');
  } catch (err) {
    if (err.statusCode === 503 && err.isAiConfigError) {
      console.log('✅ Test 1 Passed: Missing API key properly throws 503 configuration error');
      passedTests++;
    } else {
      console.error('❌ Test 1 Failed: Unexpected error type thrown for missing API key');
    }
  }

  // Set up mock for successful and failed calls
  process.env.GEMINI_API_KEY = 'fake-test-key';
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  clearClient();

  // We have to mock the @google/genai module
  // Since we require it in the service, we can intercept the module using a simple require cache trick,
  // or we can test using a stub directly on the client if it's exported, but it's not.
  // Actually, standard Node.js require caching allows us to mock it if we do it early.

  // Test 2: Require Source Code
  try {
    await analyzeCode({ sourceCode: '', language: 'javascript' });
    console.error('❌ Test 2 Failed: Should have thrown error for missing source code');
  } catch (err) {
    if (err.statusCode === 400 && err.message.includes('Source code is required')) {
      console.log('✅ Test 2 Passed: Missing source code throws 400 error');
      passedTests++;
    } else {
      console.error('❌ Test 2 Failed: Unexpected error for missing source code');
    }
  }

  const assert=require('node:assert/strict');
  const client=initializeClient();
  assert(client.models);
  passedTests++;
  client.models.generateContent=async()=>({text:'{broken'});
  await assert.rejects(analyzeCode({sourceCode:'let x=1;',language:'javascript'}),e=>e.isJsonParseError===true);
  passedTests++;
  client.models.generateContent=async()=>{throw Object.assign(Error('private marker'),{status:503})};
  await assert.rejects(analyzeCode({sourceCode:'let x=1;',language:'javascript'}),e=>!e.message.includes('private marker'));
  passedTests++;
  console.log('\n====================================================');
  console.log(`=== TEST SUMMARY: ${passedTests}/${totalTests} PASSED ===`);
  console.log('====================================================\n');
  
  // Restore process.env
  process.env = originalEnv;
  
  if (passedTests === totalTests) {
    process.exit(0);
  } else {
    process.exit(1);
  }
};

runTests();
