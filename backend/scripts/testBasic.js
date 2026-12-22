const assert=require('node:assert/strict');
const basic=require('../src/services/basicReview');
const ai=require('../src/services/aiService');
const {validateAiStructure}=require('../src/services/recoveryWorker');
const code='function sum(items){\n for(let i=0;i<=items.length;i++) total+=items[i].price;\n}';
const check=sourceCode=>basic({sourceCode,language:'javascript'});
const result=check(code);
assert.equal(result.provider,'local');
assert.equal(result.overallScore,undefined);
assert.equal(result.issues[0].lineStart,2);
assert.equal(result.issues[0].suggestedCode,'i<items.length');
assert.equal(check(code.replace('<=','<')).issues.length,0);
assert.equal(check(code.replace('items[i].price','"items[i]"')).issues.length,0);
assert.equal(check('function {').issues[0].category,'bug');
assert.equal(check('function test(){const unused=0;try{console.log(1)}catch(e){}}').issues.length,3);
assert.equal(basic({sourceCode:code,language:'java'}).issues.length,0);
const issue=result.issues[0];
const partial=validateAiStructure({...result,issues:[issue,{...issue,lineStart:0}]},code);
assert.equal(partial.issues.length,1);
assert.equal(partial.partial,true);
assert.throws(()=>validateAiStructure({...result,issues:[{...issue,lineEnd:200}]},code));

const graph=require('../src/services/architecture').architecture([
  {path:'main.js',content:"import app from './app';\napp.listen(3000);"}
]);
assert.equal(graph.workflows[0].name,'Module startup');
assert.equal(graph.workflows[0].steps[1].start,2);

async function run(){
  process.env.GEMINI_API_KEY='fixture';
  process.env.GROQ_ENABLED='false';
  const options={sourceCode:code,language:'javascript',reviewValidation:true,requestTimeout:40};
  let calls=0,aborted=false;
  ai.analyzeCode=async({signal})=>{
    calls++;
    if(calls===1) return new Promise(()=>signal.addEventListener('abort',()=>{aborted=true}));
    throw Object.assign(new Error('limited'),{status:429,headers:{'retry-after':'20'}});
  };
  await assert.rejects(ai.executeResilientAnalysis({...options,sourceCode:' '}),{statusCode:400});
  await assert.rejects(ai.executeResilientAnalysis({...options,sourceCode:'token="syntheticvalue"'}),{statusCode:400});
  assert.equal(calls,0);
  await assert.rejects(ai.executeResilientAnalysis(options),{providerFailure:true,totalAttempts:2});
  assert(aborted);
  await assert.rejects(ai.executeResilientAnalysis(options),{totalAttempts:1});
  await assert.rejects(ai.executeResilientAnalysis(options),{totalAttempts:0});
  assert.equal(calls,3);
  ai.clearClient();
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(ai.executeResilientAnalysis(options),{providerFailure:true,totalAttempts:0});
  console.log('Basic review, cancellation, cooldown and input checks passed');
}
run().catch(e=>{console.error(e);process.exitCode=1});
