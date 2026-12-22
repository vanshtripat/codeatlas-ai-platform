const assert=require('node:assert/strict');
const ai=require('../src/services/aiService');
const {validate}=require('../src/services/chatAnswer');
assert(require('../src/services/githubService').sensitive('gsk_'+'x'.repeat(25)));
const good={answer:'Returns zero.',inferred:false,evidenceIds:['E01']};
const bad={...good,evidenceIds:['E09']};
process.env.GEMINI_API_KEY='fixture';
process.env.GROQ_API_KEY='fixture';
process.env.GROQ_MODEL='fixture-model';
process.env.GROQ_ENABLED='true';
const options={allowGroq:true,sourceCode:'return 0',explanation:{systemInstruction:'Explain'},
  validateResult:v=>validate(v,[{evidence:'E01',path:'index.js',start:1,end:1,text:'return 0'}]),
  maxPrimaryAttempts:1,maxFallbackAttempts:1};
async function test(){
  let calls=[],reply=good,status=200,lastInput;
  global.fetch=async(url,init)=>{
    calls.push('groq');
    lastInput=JSON.parse(init.body).messages.at(-1).content;
    assert.equal(init.redirect,'error');
    assert.equal(JSON.parse(init.body).response_format.type,'json_object');
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]},{status});
  };
  const run=(args={})=>{calls=[];return ai.executeResilientAnalysis({...options,...args})};
  ai.analyzeCode=async()=>good;
  assert.equal((await run()).provider,'gemini');
  ai.analyzeCode=async()=>{calls.push('gemini');return calls.length===1?bad:good};
  assert.equal((await run()).provider,'gemini');
  assert.equal(calls.length,2);
  ai.analyzeCode=async()=>{calls.push('gemini');return bad};
  assert.equal((await run()).provider,'groq');
  assert.deepEqual(calls,['gemini','gemini','groq']);
  reply=bad;
  await assert.rejects(run(),e=>e.invalid);
  reply=good;
  ai.analyzeCode=async()=>{calls.push('gemini');throw Object.assign(new Error('outage'),{status:503})};
  assert.equal((await run()).modelUsed,'fixture-model');
  // The smaller backup context has its own IDs. A reference that was
  // valid for the first attempt must not survive if its excerpt was dropped.
  const compact=()=>({sourceCode:'return 1',validateResult:v=>validate(v,[
    {evidence:'E02',path:'small.js',start:1,end:1,text:'return 1'}])});
  await assert.rejects(run({prepareBackup:compact}),e=>e.invalid);
  assert.equal(lastInput,'return 1');
  reply={answer:'Returns one.',inferred:false,evidenceIds:['E02']};
  assert.equal((await run({prepareBackup:compact})).provider,'groq');
  reply=good;
  await assert.rejects(run({allowGroq:false}));
  assert(!calls.includes('groq'));
  for(const key of ['GROQ_ENABLED','GROQ_API_KEY','GROQ_MODEL']){
    const saved=process.env[key];delete process.env[key];
    await assert.rejects(run());assert(!calls.includes('groq'));process.env[key]=saved;
  }
  await assert.rejects(run({deadline:Date.now()-1}));
  assert.equal(calls.length,0);
  await assert.rejects(run({signal:AbortSignal.abort()}));
  assert.equal(calls.length,0);
  reply=good;
  ai.analyzeCode=async({model})=>{calls.push(model);return good};
  for(const provider of ['primary','fallback','groq']){
    const result=await run({allowGroq:provider==='groq',verificationProvider:provider});
    assert.equal(calls.length,1);
    assert.equal(result.provider,provider==='groq'?'groq':'gemini');
    if(provider==='fallback')assert.equal(result.modelUsed,process.env.GEMINI_FALLBACK_MODEL||'gemini-3.5-flash-lite');
  }
  status=429;
  ai.analyzeCode=async()=>{throw Object.assign(new Error('outage'),{status:503})};
  await assert.rejects(run(),e=>e.statusCode===429&&!e.message.includes('fixture'));
  await assert.rejects(run(),e=>e.retryAfter>0);
  assert(!calls.includes('groq'));
  console.log('Gateway checks passed');
}
test().catch(e=>{console.error(e);process.exitCode=1});
