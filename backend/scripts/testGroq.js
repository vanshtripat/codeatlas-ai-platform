// Offline only. Install the stub before loading the gateway or live harness.
const assert=require('node:assert/strict');
Object.assign(process.env,{GEMINI_API_KEY:'fixture',GROQ_ENABLED:'true',GROQ_MODEL:'openai/gpt-oss-120b',GROQ_API_KEY:'fixture'});
let calls=[],reply;
global.fetch=async(url,init)=>{
  calls.push(JSON.parse(init.body));
  return reply(calls.at(-1));
};
const ai=require('../src/services/aiService');
const ctx=require('../src/services/explanationContext');
const mock=require('./mockExplanation');
const groq=require('../src/services/groq');
const complete=(value,finish_reason='stop')=>Response.json({choices:[{finish_reason,
  message:{content:typeof value==='string'?value:JSON.stringify(value)}}]});
function inspect(rule){
  if(rule.type==='object'){
    assert.deepEqual(rule.required,Object.keys(rule.properties));
    assert.equal(rule.additionalProperties,false);
    Object.values(rule.properties).forEach(inspect);
  }else if(rule.type==='array') inspect(rule.items);
  else assert(['string','boolean','integer'].includes(rule.type));
}

async function run(){
  const context=[{path:'api.js',evidence:'E01',firstLine:7,lines:['const read = () => [];','read();']}];
  const original=JSON.stringify(ctx.responseJsonSchema);
  for(const type of Object.keys(ctx.fields)){
    const options={...require('../src/services/explanationEvidence').prepare(type,context),
      allowGroq:true,verificationProvider:'groq'};
    const legacy=mock({...options,explanation:{systemInstruction:ctx.instructions(type)}});
    const validateLegacy=v=>ctx.validate(v,type,context);
    legacy.sections[0].references[0].symbol='read';
    assert.equal(validateLegacy(legacy)[0].references[0].symbol,'read');
    const good=structuredClone(legacy);
    good.sections[0].references=['E01S1'];
    good.sections[0].text='The function named read returns an array.';
    reply=()=>complete(good);
    const result=await ai.executeResilientAnalysis(options);
    assert.deepEqual(result.result[0].references[0],{path:'api.js',start:7,end:7,symbol:'read'});
    const format=calls.at(-1).response_format;
    assert.equal(format.type,'json_schema');
    assert.equal(format.json_schema.strict,true);
    inspect(format.json_schema.schema);
    const section=format.json_schema.schema.properties.sections.items.properties;
    assert.deepEqual(section.heading.enum,ctx.fields[type]);
    assert.deepEqual(section.text,{type:'string'});
    assert.deepEqual(section.references.items.enum,['E01','E01S1']);
    assert.equal(section.references.items.type,'string');
    assert(!calls.at(-1).messages[0].content.includes('References require evidence'));
    const general=mock(options);
    general.sections[0].references=['E01'];
    reply=()=>complete(general);
    assert.deepEqual((await ai.executeResilientAnalysis(options)).result[0].references[0],
      {path:'api.js',start:7,end:8,symbol:''});
    for(const [patch,reason] of [
      [{start:7},'INVALID_CITATION_RANGE'],[{symbol:'unknown'},'INVALID_CITATION_SYMBOL'],
      [{symbol:null},'INVALID_CITATION_SYMBOL'],[{symbol:'read()'},'INVALID_CITATION_SYMBOL'],
      [{symbol:'obj.read'},'INVALID_CITATION_SYMBOL'],[{symbol:'const',start:2,end:2},'INVALID_CITATION_SYMBOL']
    ]){
      const bad=structuredClone(legacy);
      Object.assign(bad.sections[0].references[0],patch);
      assert.throws(()=>validateLegacy(bad),{reason});
    }
    const missing=structuredClone(legacy);
    delete missing.sections[0].references[0].symbol;
    assert.throws(()=>validateLegacy(missing),{reason:'MISSING_FIELD'});
    if(type!=='file') continue;
    const reordered=structuredClone(good);
    reordered.sections.pop();
    reordered.sections.reverse();
    reply=()=>complete(reordered);
    assert.equal((await ai.executeResilientAnalysis(options)).result.at(-1).omitted,true);
    for(const [reason,change] of [
      ['INVALID_EVIDENCE_ID',s=>s[0].references[0]='E99'],
      ['INVALID_EVIDENCE_ID',s=>s[0].references[0]={symbol:null}],
      ['INVALID_CITATION_SYMBOL',s=>s[0].text='The function named unknown reads.'],
      ['INVALID_CITATION_SYMBOL',s=>s[0].references=['E01']],
      ['MISSING_EVIDENCE',s=>s[0].references=[]],
      ['MISSING_FIELD',s=>delete s[0].inferred],
      ['INVALID_FIELD_TYPE',s=>s[0].text=null],
      ['UNEXPECTED_FIELD',s=>s[0].privateMarker=true],
      ['INVALID_SECTION_TEXT',s=>s[0].text='See line 9'],
      ['INVALID_CITATION_SYMBOL',s=>s[0].text='missing.js']
    ]){
      const bad=structuredClone(good);
      change(bad.sections);
      reply=()=>complete(bad);
      await assert.rejects(ai.executeResilientAnalysis(options),{reason});
    }
    for(const [reason,response] of [
      ['OUTPUT_TRUNCATED',()=>complete('{','length')],
      ['JSON_PARSE_FAILED',()=>complete('{privateMarker')],
      ['INVALID_STRUCTURE',()=>Response.json({})],
      ['PROVIDER_TRANSPORT',()=>{throw Error('privateMarker')}]
    ]){
      reply=response;
      await assert.rejects(ai.executeResilientAnalysis(options),e=>e.reason===reason&&!e.message.includes('privateMarker'));
    }
    await assert.rejects(ai.executeResilientAnalysis({...options,allowGroq:false}),/Backup unavailable/);
    for(const [error,reason,stage] of [
      [{code:'invalid_json_schema',param:'response_format.json_schema.schema.properties.sections'},'PROVIDER_SCHEMA_REJECTED','before_generation'],
      [{param:'max_completion_tokens'},'PROVIDER_PARAMETER_REJECTED','before_generation'],
      [{code:'json_validate_failed',failed_generation:'privateMarker'},'PROVIDER_GENERATION_FAILED','generation'],
      [{type:'privateMarker',param:'privateMarker',code:'privateMarker'},'BACKUP_REJECTED','unknown']
    ]){
      const before=calls.length;
      reply=()=>Response.json({error:{...error,message:'privateMarker'}},{status:400});
      await assert.rejects(ai.executeResilientAnalysis(options),e=>e.reason===reason&&e.statusCode===400&&
        e.diagnostics.stage===stage&&!e.isRetryable&&!JSON.stringify(e).includes('privateMarker'));
      assert.equal(calls.length,before+1);
    }
    const automatic={...options,verificationProvider:undefined};
    for(const invalid of [false,true]){
      const order=[];
      ai.analyzeCode=async({model})=>{
        order.push(model);
        if(!invalid) throw Object.assign(Error(),{status:503});
        const bad=structuredClone(good);
        bad.sections[0].references[0]='E99';
        return bad;
      };
      reply=()=>{order.push('groq');return complete(good)};
      assert.equal((await ai.executeResilientAnalysis(automatic)).provider,'groq');
      assert.deepEqual(order,[process.env.GEMINI_MODEL||'gemini-3.8-flash',process.env.GEMINI_FALLBACK_MODEL||'gemini-3.5-flash-lite','groq']);
      order.length=0;
      await assert.rejects(ai.executeResilientAnalysis({...automatic,allowGroq:false,maxPrimaryAttempts:1,maxFallbackAttempts:1}));
      assert(!order.includes('groq'));
    }
  }
  assert.equal(JSON.stringify(ctx.responseJsonSchema),original);
  const verify=params=>ai.executeResilientAnalysis({...params,verificationProvider:'groq',allowGroq:true});
  const reports=require('../src/services/reports');
  const packed=reports.pack([{path:'api.js',content:'return read();'}],[]);
  const multi=reports.params(packed,'General');
  const id=packed.evidence[0].evidence;
  const finding={title:'Read',severity:'info',category:'style',explanation:'Read',impact:'Clarity',
    suggestion:'Document',suggestedCode:'',references:[{evidence:id,start:1,end:1}]};
  reply=()=>complete({summary:'Brief',limitations:'Partial',learningPoints:[],findings:[finding]});
  assert.equal((await verify(multi)).result.findings[0].references[0].path,'api.js');
  inspect(calls.at(-1).response_format.json_schema.schema);
  finding.references[0].end=2;
  await assert.rejects(verify(multi),{reason:'INVALID_CITATION_RANGE'});
  const chat=require('../src/services/chatAnswer').parameters('What?',[],'',[
    {evidence:id,path:'api.js',text:'return read();',start:1,end:1}]);
  reply=()=>complete({answer:'Reads.',inferred:false,evidenceIds:[id]});
  assert.equal((await verify(chat)).result.citations[0].path,'api.js');
  const review={sourceCode:'return read();',language:'javascript',reviewValidation:true};
  const issue={title:'Read',category:'style',severity:'info',lineStart:1,lineEnd:1,explanation:'Read',
    whyItMatters:'Clarity',suggestion:'Document',suggestedCode:''};
  reply=()=>complete({summary:'Brief',overallScore:90,strengths:[],learningPoints:[],issues:[issue]});
  assert.equal((await verify(review)).result.issues[0].lineStart,1);
  issue.lineEnd=2;
  await assert.rejects(verify(review),{reason:'INVALID_CITATION_RANGE'});
  assert(groq.retryDelay(new Date(Date.now()+15000).toUTCString())>12000);

  // Exercise the actual serial CLI with synthetic responses and no network.
  calls=[];
  const rows=[],log=console.log;
  process.argv.push('--enable-live','--task=all','--provider=groq','--limit=6','--delay-ms=1');
  reply=({messages})=>{
    if(calls.length===1) return complete({overallScore:90,summary:'Good',issues:[],strengths:[],learningPoints:[]});
    if(calls.length===3) return complete('{privateMarker');
    if(calls.length===5) return new Response(null,{status:429,headers:{'retry-after':'30'}});
    const result=mock({sourceCode:messages[1].content,explanation:{systemInstruction:messages[0].content}});
    result.sections[0].references=['E01'];
    return complete(result);
  };
  console.log=line=>rows.push(JSON.parse(line));
  try {await require('./liveProviders')} finally {console.log=log}
  assert.equal(process.exitCode,1);
  process.exitCode=0;
  assert.equal(rows.length,6);
  assert(rows[0].complete&&rows[1].complete&&rows[3].complete);
  assert.equal(rows[2].failure,'JSON_PARSE_FAILED');
  assert(!JSON.stringify(rows).includes('privateMarker'));
  assert.equal(rows[4].http,429);
  assert.equal(rows[4].retryAfterMs,30000);
  assert.equal(rows[5].failure,'Skipped - provider cooldown active');
  assert.equal(rows[5].requests,0);
  assert(rows.every(row=>!row.correctionAttempted&&!row.fallbackDispatched&&row.requests<=1));
  assert.equal(rows[5].used,5);
  await assert.rejects(groq.execute({}),{reason:'PROVIDER_COOLDOWN'});
  assert.equal(calls.length,5);
  console.log('Offline strict Groq and live harness checks passed');
}
run().catch(e=>{console.error(e);process.exitCode=1});
