// Explicit, serial, synthetic checks. No database and no automatic fallback.
const args=process.argv.slice(2);
const value=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const limit=Number(value('limit'));
const timeout=Number(value('timeout')??30000);
const delay=Number(value('delay-ms')??0);
const simulate=args.includes('--simulate-gemini-outage');
const providers=['primary','fallback','groq'];
const tasks=['review','repository','file','workflow','chat','multi'];
const selected=(k,values)=>value(k)==='all'?values:values.filter(v=>v===value(k));
const pairs=selected('provider',providers).flatMap(p=>selected('task',tasks).map(t=>[p,t]));
if((simulate&&(value('provider')!=='groq'||limit!==1||pairs.length!==1))||
  !Number.isInteger(delay)||delay<0||delay>3600000||!Number.isInteger(timeout)||timeout<1000||timeout>60000||!args.includes('--enable-live')||!Number.isInteger(limit)||limit<1||limit>18||!pairs.length||pairs.length>limit) {
  console.error('Live checks disabled. Specify --enable-live --provider=primary|fallback|groq|all --task=review|repository|file|workflow|chat|multi|all --limit=N covering all selected pairs (1–18).');
  console.error('Optional --delay-ms=0..3600000 between checks.');
  process.exitCode=2;
} else {
  require('dotenv').config({path:require('node:path').join(__dirname,'../.env'),quiet:true});
  module.exports=run().catch(()=>{console.error('Setup failed');process.exitCode=1});
}
async function run(){
  const ai=require('../src/services/aiService');
  const groq=require('../src/services/groq');
  const reports=require('../src/services/reports');
  const ctx=require('../src/services/explanationContext');
  const chat=require('../src/services/chatAnswer');
  const files=[{path:'api.js',content:"import {read} from './data.js';\nrouter.get('/items',(req,res)=>res.json(read()));"},
    {path:'data.js',content:'export function read(){ return []; }'}];
  const packed=reports.pack(files,[{from:'api.js',to:'data.js',start:1}]);
  const sourceCode=files[0].content;
  function task(name){
    if(name==='review') return {sourceCode,language:'javascript',validateResult:v=>require('../src/services/recoveryWorker').validateAiStructure(v,sourceCode)};
    if(name==='multi') return reports.params(packed,'General');
    if(name==='chat') return chat.parameters('How are items returned?',[],'file:api.js',packed.evidence.map(e=>({
      evidence:e.evidence,path:e.path,start:1,end:e.lines.length,text:e.lines.join('\n')
    })));
    const context=ctx.select(files,'api.js',[],ctx.limits,name==='workflow'?2:1);
    return require('../src/services/explanationEvidence').prepare(name,context,files);
  }
  const network=global.fetch;
  const analyze=ai.analyzeCode;
  let simulatedAttempts=0;
  if(simulate) ai.analyzeCode=async()=>{
    simulatedAttempts++;
    throw Object.assign(new Error('Simulated outage'),{status:503});
  };
  let used=0,current;
  const cooldown=new Map();
  // Both the installed Gemini SDK and the Groq adapter call fetch. Count
  // dispatches before I/O so even failed attempts consume the allowance.
  global.fetch=async(input,options={})=>{
    const url=new URL(input.url||input);
    if(!current||used>=limit||current.requests||(simulate&&simulatedAttempts!==2)||
       url.origin!==current.origin)throw Error('Request outside verification budget');
    used++;
    current.requests++;
    const response=await network(input,{...options,redirect:'error'});
    current.http=response.status;
    if(response.status===429){
      cooldown.set(current.origin,Date.now()+groq.retryDelay(response.headers.get('retry-after')));
    }
    return response;
  };
  try{
    for(const [provider,name] of pairs){
      if(used&&delay) await require('node:timers/promises').setTimeout(delay);
      const start=Date.now();
      const model=process.env[{primary:'GEMINI_MODEL',fallback:'GEMINI_FALLBACK_MODEL',groq:'GROQ_MODEL'}[provider]]?.trim();
      const backup=provider==='groq';
      current={origin:backup?'https://api.groq.com':'https://generativelanguage.googleapis.com',requests:0};
      const status={provider,task:name,generated:false,validated:false,citations:name==='review'?'n/a':'unchecked',complete:false};
      let category='configuration';
      if(simulate) status.simulated='Both Gemini models unavailable locally. Only Groq is live.';
      try{
        if(simulate&&!process.env.GEMINI_API_KEY?.trim()) throw Error();
        if(!/^[\w./-]{1,100}$/.test(model||'')||require('../src/services/githubService').sensitive(model)||
          !(backup?groq.enabled():process.env.GEMINI_API_KEY?.trim()))throw Error();
        status.model=model;
        const remaining=cooldown.get(current.origin)-Date.now();
        if(remaining>0) throw Object.assign(new Error(),{reason:'PROVIDER_COOLDOWN',retryAfter:remaining});
        const params=task(name);
        if(params.evidenceIds) status.suppliedIds=params.evidenceIds.length;
        category='PROVIDER_TRANSPORT';
        const response=await ai.executeResilientAnalysis({...params,verificationProvider:simulate?undefined:provider,
          allowGroq:backup,requestTimeout:timeout,deadline:start+timeout,
          validateResult:raw=>{
            status.generated=true;
            category='INVALID_STRUCTURE';
            const result=params.validateResult(raw);
            status.validated=true;
            if(result.partial||Array.isArray(result)&&result.some(s=>s.omitted)) status.partial=true;
            if(name!=='review')status.citations=status.partial?'partial':name==='multi'&&!result.findings.length?'no findings':'verified';
            return result;
          }});
        category='attribution';
        status.actualProvider=response.provider;
        if(!status.validated||response.provider!==(backup?'groq':'gemini')||response.modelUsed!==model||
          current.requests!==1||!(current.http>=200&&current.http<300))throw Error();
        status.complete=!status.partial;
      }catch(e){
        const skipped=!current.requests&&['PROVIDER_COOLDOWN','QUOTA_EXCEEDED'].includes(e.reason);
        const safeReasons=['INVALID_STRUCTURE','INVALID_SECTION_COUNT','INVALID_SECTION_HEADING',
          'MISSING_FIELD','INVALID_FIELD_TYPE','UNEXPECTED_FIELD','INVALID_ENUM','INVALID_EVIDENCE_ID',
          'INVALID_CITATION_PATH','INVALID_CITATION_RANGE','INVALID_CITATION_SYMBOL','MISSING_EVIDENCE',
          'INVALID_CHAT_EVIDENCE','INVALID_REVIEW','OUTPUT_TOO_LONG','OUTPUT_TRUNCATED','JSON_PARSE_FAILED',
          'BACKUP_CONTEXT_LIMIT','BACKUP_INCOMPLETE','BACKUP_REJECTED','PROVIDER_BLOCKED','REQUEST_REJECTED',
          'INVALID_SECTION_TEXT','INVALID_REFERENCES','PROVIDER_SCHEMA_REJECTED','PROVIDER_PARAMETER_REJECTED',
          'PROVIDER_GENERATION_FAILED','PROVIDER_UNAVAILABLE'];
        if(e.diagnostics) status.diagnostics=e.diagnostics;
        if(e.invalid&&e.sectionInfo) status.section=e.sectionInfo;
        if(e.invalid&&e.rule) status.rule=e.rule;
        if(['OPTIONAL_SYMBOL_FORMAT_INVALID','SYMBOL_NOT_FOUND_IN_EXCERPT','SYMBOL_NOT_IN_REFERENCES',
          'EMPTY_SECTION_TEXT','SECTION_TOO_LONG','UNSUPPORTED_TEXT_FORMAT','MISSING_REQUIRED_EVIDENCE','UNKNOWN_EVIDENCE_ID'].includes(e.detail))
          status.detail=e.detail;
        status.failure=skipped?'Skipped - provider cooldown active':current.http===429?'PROVIDER_RATE_LIMIT':
          current.http===503?'PROVIDER_UNAVAILABLE':e.statusCode===504?'PROVIDER_TIMEOUT':
          e.isJsonParseError?'JSON_PARSE_FAILED':safeReasons.includes(e.reason)?e.reason:category;
        if(skipped) status.reason='PROVIDER_COOLDOWN';
        if(e.reason==='OUTPUT_TRUNCATED') status.reason='OUTPUT_TOKEN_LIMIT';
        if(e.invalid) status.generated=true;
        if(e.invalid&&e.field) status.field=e.field;
        const retryAfter=Math.max(e.retryAfter||0,(cooldown.get(current.origin)||0)-Date.now());
        if(retryAfter>0) status.retryAfterMs=retryAfter;
        process.exitCode=1;
      }
      if(simulate) status.simulatedGeminiAttempts=simulatedAttempts;
      status.correctionAttempted=false; // Verification permits only one external request.
      status.fallbackDispatched=simulate&&current.requests===1;
      console.log(JSON.stringify({...status,http:current.http,connected:!!current.http,
        requests:current.requests,used,ms:Date.now()-start}));
      current=null;
    }
  }finally{global.fetch=network;ai.analyzeCode=analyze}
}
