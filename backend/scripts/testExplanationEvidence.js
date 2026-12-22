const assert=require('node:assert/strict');
process.env.GEMINI_API_KEY='fixture';
global.fetch=async()=>{throw Error('No network in evidence tests')};
const ai=require('../src/services/aiService');
const ctx=require('../src/services/explanationContext');
const {prepare}=require('../src/services/explanationEvidence');
const mock=require('./mockExplanation');
const client=ai.initializeClient();
const files=[
  {path:'api.js',content:"import {readItems} from './data.js';\n\nrouter.get('/items',(req,res)=>res.json(readItems().map(x=>x.id)));"},
  {path:'data.js',content:'export function readItems(){ return []; }'}
];
function fixture(kind,source=files,line=kind==='workflow'?3:1){
  const context=ctx.select(source,'api.js',[],ctx.limits,line);
  return prepare(kind,context,source);
}
function answer(options,text,refs,index=0){
  const value=mock(options);
  Object.assign(value.sections[index],{text,references:refs});
  return value;
}
async function run(){
  for(const kind of ['file','workflow','repository']){
    const options=fixture(kind);
    const response=answer(options,'Calls `readItems()` and uses `res.json`.',['E01','E02S1']);
    client.models.generateContent=async({config,contents})=>{
      assert.equal(contents,options.sourceCode);
      const props=config.responseJsonSchema.properties.sections.items.properties;
      assert.deepEqual(props.references.items,{type:'string',enum:['E01','E02','E02S1']});
      assert.deepEqual(props.text,{type:'string'});
      assert(!config.systemInstruction.includes('start and end'));
      return {text:JSON.stringify(response)};
    };
    for(const provider of ['primary','fallback']){
      const result=await ai.executeResilientAnalysis({...options,verificationProvider:provider});
      assert.equal(result.provider,'gemini');
      assert.deepEqual(result.result[0].references,[
        {path:'api.js',start:kind==='workflow'?3:1,end:3,symbol:''},
        {path:'data.js',start:1,end:1,symbol:'readItems'}
      ]);
    }
  }
  for(const separator of ['\n','\r\n','\r']){
    const options=fixture('workflow',[{path:'api.js',content:['// start','','const handleUser = () => true;'].join(separator)}]);
    const result=options.validateResult(answer(options,'Defines `handleUser`.',['E01S1']));
    assert.deepEqual(result[0].references,[{path:'api.js',start:3,end:3,symbol:'handleUser'}]);
    for(const start of [0,1,3])
      assert.throws(()=>options.validateResult(answer(options,'Statement.',[{evidence:'E01',start,end:start,symbol:''}])),{reason:'INVALID_EVIDENCE_ID'});
  }
  const workflow=fixture('workflow');
  const check=(text,ids=['E01'])=>{
    const value=answer(workflow,text,ids,4);
    if(text.trim()!=='Unknown') Object.assign(value.sections[0],{text:'Unknown',references:[]});
    return workflow.validateResult(value)[4];
  };
  const mixed=answer(workflow,'Calls missing().',['E01'],4);
  mixed.sections.reverse();
  const recovered=workflow.validateResult(mixed);
  assert.equal(recovered[4].omitted,true);
  assert.deepEqual(recovered[4].references,[]);
  assert.equal(recovered[0].references[0].path,'api.js');
  assert.equal(check('Entry point: GET /items — [callback].').references[0].start,3);
  assert.throws(()=>check('GET /invented'),{rule:'route'});
  assert.throws(()=>check('See line 20.'),{rule:'source_line'});
  assert.throws(()=>check('Calls router.fake().'),{rule:'method'});
  assert.throws(()=>check('See missing.js.'),{rule:'file_path'});
  assert.throws(()=>check('Dependencies include invented.'),{rule:'import'});
  assert.throws(()=>check('Dependencies include router.'),{rule:'import'});
  const middleware=fixture('repository',[{path:'authMiddleware.js',content:'export default () => true;'}]);
  const auth=answer(middleware,'Authentication is handled by authMiddleware.js.',['E01']);
  assert.equal(middleware.validateResult(auth)[0].references[0].path,'authMiddleware.js');
  const framework=fixture('file',[{path:'src/server.js',content:"import express from 'express'; import mongoose from 'mongoose'; app.use(express.json());"}]);
  for(const text of ['Express uses app.use() to register middleware.', 'Dependencies include `express` and `mongoose`.',
    'The application starts from src/server.js.', 'The module imports express and mongoose.']){
    assert.equal(framework.validateResult(answer(framework,text,['E01']))[0].text,text);
  }
  assert.equal(check('  Uses  `map()`\r\n and router.get().  ').text,'Uses `map()` and router.get().');
  assert.equal(check('Calls readItems().').references[0].start,3);
  assert.equal(check('The callback uses `x.id`.').inferred,false);
  assert.equal(check('  Unknown  ',[]).text,'Unknown');
  assert.equal(check('A callback processes the items.').references[0].symbol,'');
  for(const [text,ids,detail] of [
    ['  ',undefined,'EMPTY_SECTION_TEXT'],['a'.repeat(651),undefined,'SECTION_TOO_LONG'],
    ['See line 3.',undefined,'UNSUPPORTED_TEXT_FORMAT'],['See missing.js.',undefined,'SYMBOL_NOT_IN_REFERENCES'],
    ['Invented `ghost`.',undefined,'SYMBOL_NOT_IN_REFERENCES'],
    ['Calls `x.id()`.',undefined,'SYMBOL_NOT_IN_REFERENCES'],
    ['Calls `router.save`.',undefined,'SYMBOL_NOT_IN_REFERENCES'],
    ['Defines `readItems`.',['E01'],'SYMBOL_NOT_IN_REFERENCES'],
    ['Reads items.',[],'MISSING_REQUIRED_EVIDENCE'],['Reads items.',['E88'],'UNKNOWN_EVIDENCE_ID']
  ]){
    assert.throws(()=>check(text,ids),e=>e.detail===detail&&e.sectionInfo.heading==='Important functions'&&
      e.sectionInfo.textLength===text.length&&e.sectionInfo.maxLength===650);
  }
  const imported=fixture('file',[{path:'api.js',content:"import {readItems} from './data.js';"}]);
  assert.equal(check('See api.js (entry point) — version 2.1.').text,'See api.js (entry point) — version 2.1.');
  const manifest=fixture('repository',[{path:'package.json',content:'{"dependencies":{"my-package":"1.0.0"}}'}]);
  assert.equal(manifest.validateResult(answer(manifest,'Dependencies include `my-package`.',['E01']))[0].references[0].path,'package.json');
  assert.throws(()=>manifest.validateResult(answer(manifest,'Dependencies include `made-up`.',['E01'])),{reason:'INVALID_CITATION_SYMBOL'});
  assert.equal(imported.validateResult(answer(imported,'Imports `readItems`.',['E01']))[0].references[0].end,1);
  const prompts=[];
  let dispatches=0;
  client.models.generateContent=async()=>{
    dispatches++;
    return {text:JSON.stringify(answer(workflow,'  Uses  res.json()\r\n to respond. ',['E01']))};
  };
  const normalized=await ai.executeResilientAnalysis({...workflow,verificationProvider:'primary'});
  assert.equal(normalized.result[0].text,'Uses res.json() to respond.');
  assert.equal(dispatches,1);
  client.models.generateContent=async({config,contents})=>{
    prompts.push(config.systemInstruction);
    assert.equal(contents,workflow.sourceCode);
    return {text:JSON.stringify(prompts.length===1?answer(workflow,'privateMarker',['E99']):mock(workflow))};
  };
  const retry={...workflow,maxPrimaryAttempts:1,maxFallbackAttempts:1};
  assert.equal((await ai.executeResilientAnalysis(retry)).attempts,2);
  assert.equal(prompts.length,2);
  assert(!prompts[0].includes('Correction'));
  assert.match(prompts[1],/Correction 1 .*UNKNOWN_EVIDENCE_ID.*E01, E02, E02S1/);
  assert(!prompts[1].includes('privateMarker'));
  prompts.length=0;
  await assert.rejects(ai.executeResilientAnalysis({...retry,verificationProvider:'primary'}),{reason:'INVALID_EVIDENCE_ID'});
  assert.equal(prompts.length,1);
  console.log('Shared provider evidence and correction checks passed');
}
run().catch(e=>{console.error(e);process.exitCode=1});
