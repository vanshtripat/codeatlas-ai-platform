const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const mongoose = require('mongoose');
let replica;
const app = require('../src/app');
const { generateToken } = require('../src/utils/jwt');
const { parseUrl, snapshot, limits } = require('../src/services/githubService');
const { initialize, claim, execute } = require('../src/services/repositoryService');
const Job = require('../src/models/RepositoryJob');
const File = require('../src/models/RepositoryFile');
const { mockGithub, code, commit } = require('./mockGithub');
const url = 'https://github.com/example/demo';
const repo = parseUrl(url);
const user = () => new mongoose.Types.ObjectId().toString();
const a = user(), b = user();
let server;
before(async () => {
  process.env.JWT_SECRET = require('node:crypto').randomUUID();
  replica = await require('mongodb-memory-server').MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri());
  await initialize();
  server = app.listen(0, '127.0.0.1');
  await require('events').once(server, 'listening');
});
after(async () => { server?.close(); await mongoose.disconnect(); await replica?.stop(); });

async function api(identity, path = '', method = 'GET', body) {
  if(identity)await require('../src/models/User').collection.updateOne({_id:new mongoose.Types.ObjectId(identity)},
    {$setOnInsert:{name:'Fixture',email:identity+'@example.org'}},{upsert:true});
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/repositories' + path, {
    method, body: JSON.stringify(body), headers: {
      'Content-Type': 'application/json', Authorization: identity ? 'Bearer ' + generateToken(identity) : ''
    }
  });
  return { status: res.status, ...await res.json() };
}

test('owned graph, revision-bound chat, provider fallback and durable recovery',async()=>{
  const owner=user(), stranger=user();
  const root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub({routes:true}));
  const {snapshot}= (await api(owner,root)).repository;
  const base=root+'/conversations', post=(p,b)=>api(owner,p,'POST',b);
  const graph=root+'/dependencies?snapshot='+snapshot+'&path=services/read.ts';
  const oldKey=process.env.GEMINI_API_KEY, original=ai.analyzeCode;
  const Conversation=require('../src/models/Conversation');
  const worker=require('../src/services/chatService');
  const uuid=require('node:crypto').randomUUID;
  try {
    delete process.env.GEMINI_API_KEY;
    assert.equal((await api(stranger,graph)).status,404);
    const data=await api(owner,graph);
    assert.equal(data.coverage,'partial');
    assert.deepEqual(data.dependencies.incoming,['routes/api.ts']);
    const item=base+'/'+(await post(base,{snapshot})).id;
    const other=base+'/'+(await post(base,{snapshot})).id;
    assert.equal((await api(stranger,item)).status,404);
    assert.equal((await api(owner,base+'/bad')).status,400);
    const Repo=require('../src/models/Repository');
    const isolated=await Repo.create({user:owner,slot:9,fullName:'example/other',snapshot:'other',activeCommitSha:commit});
    assert.equal((await api(owner,'/'+isolated._id+'/conversations/'+item.split('/').pop())).status,404);
    await Repo.deleteOne({_id:isolated._id});
    const endpoint=item+'/messages';
    const body={requestId:uuid(),question:'Explain GET /items',context:'workflow:0'};
    assert.equal((await post(root+'/search',{...body,snapshot})).matches[0].path,'routes/api.ts');
    assert.equal((await post(endpoint,{...body,context:'file:.env'})).status,400);
    await post(endpoint,body);
    await post(endpoint,body);
    const read=async()=> (await api(owner,item)).turns;
    assert.equal((await read()).length,1);
    assert.equal((await read())[0].status,'failed');
    assert.ok((await read())[0].matches[0].preview.includes('router.get'));
    assert.equal((await api(owner,other)).turns.length,0);
    process.env.GEMINI_API_KEY='mock';
    let calls=0, prompts=[];
    ai.analyzeCode=({sourceCode})=>{
      assert(!sourceCode.includes('fake-credential'));
      prompts.push(JSON.parse(sourceCode));
      calls++;
      if(calls===3) throw Object.assign(new Error('unavailable'),{status:503});
      return {answer:'Fixture response',inferred:false,evidenceIds:[calls===1?'E99':'E01']};
    };
    await post(endpoint,{...body,retry:true});
    await Conversation.updateOne({user:owner,active:body.requestId},{due:new Date(0),attempts:0,token:'expired'});
    await Promise.all([worker.runOne(),worker.runOne()]);
    assert.equal(calls,2);
    assert.equal((await read())[0].citations[0].path,'routes/api.ts');
    await post(endpoint,{question:'What does it read?',requestId:uuid()});
    await worker.runOne();
    assert.equal(calls,4);
    assert.deepEqual(prompts.at(-1).history,[body.question]);
    assert.equal((await read())[1].status,'completed');
    ai.analyzeCode=()=>{throw Object.assign(new Error('unavailable'),{status:503})};
    await post(endpoint,{...body,requestId:uuid()});
    await worker.runOne();
    assert.equal((await read())[2].status,'failed');
    assert.equal((await read())[0].answer,'Fixture response');
    await api(owner,other,'DELETE');
    assert.equal((await api(owner,other)).status,404);
    await post(root+'/refresh');
    await execute(await claim(),mockGithub({routes:true,revision:'c'.repeat(40)}));
    assert.equal((await api(owner,item)).stale,true);
    assert.equal((await post(endpoint,body)).status,409);
    await api(owner,root,'DELETE');
    assert.equal(await Conversation.countDocuments({user:owner}),0);
  } finally {process.env.GEMINI_API_KEY=oldKey;ai.analyzeCode=original;}
});

test('report ownership, size, evidence, recovery, revision and static health',async()=>{
  const owner=user(), root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub({routes:true}));
  const {snapshot}= (await api(owner,root)).repository;
  const reports=require('../src/services/reports'),path=root+'/reports';
  const payload={snapshot,paths:['routes/api.ts','services/read.ts'],focus:'General'};
  const post=(changes={})=>api(owner,path,'POST',{...payload,...changes});
  const old=ai.analyzeCode,key=process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    const result=await api(owner,root+'/intelligence');
    assert.equal(result.info.coverage,'partial');
    assert.deepEqual(result.health.docs,['README.md']);
    const files=[{path:'x.js',content:"import './y'"},{path:'y.js',content:"import './x'"}];
    const health=require('../src/services/health')(files,architecture(files));
    assert.deepEqual(health.docs,[]);assert.equal(health.cycles.length,1);
    assert.equal((await post()).status,503);
    assert.equal((await post({paths:['README.md']})).status,400);
    assert.equal((await post({paths:['missing.js']})).status,404);
    assert.throws(()=>reports.pack(files.map(f=>({...f,content:'foo\n'.repeat(3500)})),[]),e=>e.status===413);
    assert.equal((await api(user(),path,'POST',payload)).status,404);
    process.env.GEMINI_API_KEY='mock';
    const {id}=await post();
    assert.ok(id); assert.equal((await post()).id,id);
    ai.analyzeCode=require('./mockReport');
    assert.throws(()=>reports.validate(ai.analyzeCode(),[]));
    await Promise.all([reports.runOne(),reports.runOne()]);
    const [report]=(await api(owner,path)).reports;
    assert.equal(report.commit,commit);
    assert.equal(report.provider,'gemini');
    assert.deepEqual(report.result.findings[0].references.map(r=>r.path),payload.paths);
    assert.equal(report.result.imports.length,1);
    await api(owner,root+'/refresh','POST');
    await execute(await claim(),mockGithub({revision:'d'.repeat(40)}));
    assert.equal((await post()).status,409);
    assert.equal((await api(owner,path)).reports[0].commit,commit);
    await api(owner,root,'DELETE');
    assert.equal(await require('../src/models/Report').countDocuments({user:owner}),0);
  } finally {ai.analyzeCode=old;process.env.GEMINI_API_KEY=key;}
});

test('budget lookup is pinned, scoped, deduplicated and usable without AI',async()=>{
  const owner=user(),root='/'+(await api(owner,'','POST',{url})).id;
  const original=limits.files;
  limits.files=1;
  try {await execute(await claim(),mockGithub({routes:true}));} finally {limits.files=original}
  const repository=(await api(owner,root)).repository;
  const {snapshot}=repository;
  const file=await File.findOne({user:owner,path:'services/read.ts'}).lean();
  const demand=require('../src/services/onDemand');
  const github=mockGithub({routes:true});
  let calls=0;
  const fetchBlob=(...args)=>{calls++;return github(...args)};
  const lookup=(change={})=>demand.load(repository,{...file,...change},fetchBlob);
  assert.equal(await lookup({user:user()}),null);
  assert.equal(await lookup({commitSha:'x'}),null);
  assert.equal(await lookup({skipReason:'Possible secret'}),null);
  assert.equal(calls,0);
  const start=performance.now();
  const [a,b]=await Promise.all([lookup(),lookup()]);
  assert(a.content.includes('function read'));assert.equal(a.content,b.content);
  console.log('Controlled lookup ms and bytes',performance.now()-start,a.size);
  assert.equal(calls,2);
  const previous=process.env.REPO_DEMAND_FILES;
  try{
    process.env.REPO_DEMAND_FILES='1';
    assert.equal(await lookup({_id:user()}),null);
    assert.equal(calls,2);
  }finally{
    if(previous===undefined)delete process.env.REPO_DEMAND_FILES;
    else process.env.REPO_DEMAND_FILES=previous;
  }
  const body={snapshot,question:'Explain services/read.ts'};
  assert.equal((await api(user(),root+'/search','POST',body)).status,404);
  assert.equal((await api(owner,root+'/search','POST',body)).matches[0].path,file.path);
  const link=root+'/files/'+file._id+'?revision='+snapshot;
  assert.equal((await api(owner,link)).file.content,a.content);
  assert.equal((await api(user(),link)).status,404);
  assert.equal((await api(owner,root+'/search','POST',{snapshot,question:'Kubernetes ingress controller?'})).matches.length,0);
  assert.equal(await File.countDocuments({user:owner,indexStatus:'indexed'}),1);
  await api(owner,root+'/refresh','POST');
  await execute(await claim(),mockGithub({revision:'d'.repeat(40)}));
  assert.equal((await api(owner,link)).status,404);
  assert.equal(await lookup(),null);
  assert.equal(calls,4);
  await api(owner,root,'DELETE');
});

test('canonical public paths only', () => {
  for (const suffix of ['', '/', '.git', '.git/']) assert.deepEqual(parseUrl(url + suffix), repo);
  for (const invalid of ['http://github.com/a/b','https://localhost/a/b','https://127.0.0.1/a/b',
    'https://10.0.0.1/a/b','https://user@github.com/a/b','https://github.com.evil/a/b',
    'https://github.com/-a/b','https://github.com/a--b/b','https://github.com/a/..',
    url+'?x',url+'#x',url+'/tree',url+'%2f..',url+'\\path','bad',null,{}]) assert.equal(parseUrl(invalid), null);
});
const read = (options, overrides) => snapshot(repo, async () => {}, mockGithub(options), { ...limits, ...overrides });
test('pinned branch, nested source, skipped files and coverage', async () => {
  const { fields, files } = await read();
  assert.equal(fields.defaultBranch, 'stable');
  assert.equal(fields.activeCommitSha, commit);
  assert.equal(fields.coverage, 'partial');
  assert.equal(fields.indexedFileCount, 2);
  assert.equal(fields.skippedFileCount, 9);
  assert.equal(fields.totalIndexedBytes, Buffer.byteLength(code) + 5);
  assert.equal(files.find(f => f.path === 'src/lib/main.js').content, code);
  for (const file of files.filter(f => f.indexStatus === 'skipped')) {
    assert.ok(file.skipReason);
    assert.equal(file.content, undefined);
  }
});
test('file, byte, request, tree limits, truncated and empty trees', async () => {
  for (const overrides of [{ files: 1 }, { bytes: 5 }, { requests: 4 }]) {
    const result = await read({}, overrides);
    assert.equal(result.fields.totalIndexedBytes, 5);
    assert.equal(result.files[0].path, 'README.md');
  }
  assert.ok((await read({}, { tree: 1 })).fields.truncated);
  assert.ok((await read({ truncated: true })).fields.truncated);
  assert.equal((await read({ empty: true })).fields.fileCount, 0);
});
test('redirect and private repository rejection', async () => {
  await assert.rejects(snapshot(repo, null, async () => Response.redirect('http://localhost/')), /declined/);
  await assert.rejects(snapshot(repo, null, async () => Response.json({ private: true })), /public/);
});

test('secondary throttling, exhausted quota and corrupted blobs', async () => {
  await assert.rejects(snapshot(repo, null, async () => Response.json({ message: 'secondary rate limit' }, { status: 403 })),
    err => err.rateLimited && err.retryAt > new Date());
  const mock = mockGithub();
  await assert.rejects(snapshot(repo, null, async (...args) => {
    const res = await mock(...args);
    res.headers.set('x-ratelimit-remaining','0');
    return res;
  }), err => err.rateLimited);
  await assert.rejects(snapshot(repo, async () => {}, async (...args) => args[0].includes('/git/blobs/') ?
    Response.json({ encoding:'base64', content:'QQ==' }) : mock(...args)), /integrity/);
});

test('ownership, atomic duplicate prevention, persisted source and failed refresh', async () => {
  assert.equal((await api(null)).status, 401);
  assert.equal((await api(a, '/bad')).status, 400);
  assert.equal((await api(a, '?page=-1')).status, 400);
  const create = () => api(a, '', 'POST', { url, user: b });
  const pair = await Promise.all([create(), create()]);
  assert.deepEqual(pair.map(r => r.status).sort(), [202,409]);
  const id = pair.find(r => r.id).id;
  const path = '/' + id;
  assert.equal((await api(a, '', 'POST', { url: url+'2' })).status, 409);
  assert.equal((await api(a, path + '/status')).job.status, 'queued');
  const claimed = (await Promise.all([claim(),claim()])).filter(Boolean);
  assert.equal(claimed.length, 1);
  await execute(claimed[0], mockGithub());
  const saved = (await api(a, path)).repository;
  assert.equal(saved.job.status, 'completed');
  const tree = await api(a, path + '/tree');
  assert.ok(tree.files.every(f => !('content' in f)));
  const file = path + '/files/' + tree.files.find(f => f.path.endsWith('main.js'))._id;
  assert.equal((await api(a,file)).file.content, code);
  assert.equal((await api(b)).repositories.length, 0);
  for (const [route, method] of [[path],[file],[path + '/tree'],[path+'/status'],[path + '/refresh','POST'],[path,'DELETE']])
    assert.equal((await api(b, route, method)).status, 404);
  assert.equal((await api(a,path+'/refresh','POST')).status, 202);
  await execute(await claim(), async () => new Response(null,{ status:404 }));
  assert.equal((await api(a,path+'/status')).job.status, 'failed');
  assert.equal((await api(a,file)).file.content, code);
  assert.equal((await api(a,path+'/refresh','POST')).status, 202);
  const stale = await claim();
  await Job.updateOne({ _id: stale.id }, { leaseExpiresAt: new Date(0) });
  const recovered = await claim();
  assert.equal(recovered.attempts, 2);
  await execute(stale, mockGithub());
  assert.equal((await api(a,path+'/status')).job.status, 'processing');
  await execute(recovered, mockGithub());
  assert.equal((await api(a,file)).status,404);
  assert.equal(await File.countDocuments({ repository:id }), 11);
  assert.equal((await api(a,path+'/refresh','POST')).status,202);
  const active = await claim();
  await execute(active, async (...args) => {
    if (args[0].endsWith('/demo')) assert.equal((await api(a,path,'DELETE')).status,200);
    return mockGithub()(...args);
  });
  assert.equal(await File.countDocuments({ repository:id }),0);
  assert.equal(await Job.countDocuments({ repository:id }),0);
  assert.equal((await api(a,path)).status,404);
});

test('rate reset, bounded retries and repository quota', async () => {
  const { id } = await api(b,'','POST',{url});
  const reset = Math.ceil(Date.now()/1000) + 300;
  await execute(await claim(), async () => new Response(null,{status:403,headers:{
    'x-ratelimit-remaining':'0','x-ratelimit-reset':String(reset)
  }}));
  const status = () => api(b,'/'+id+'/status').then(r => r.job);
  assert.ok(Date.parse((await status()).nextRetryAt) >= reset * 1000);
  assert.equal(await claim(), null);
  for (let i=2;i<=3;i++) {
    await Job.updateOne({repository:id},{nextRetryAt:new Date(0)});
    await execute(await claim(),async () => new Response(null,{status:503}));
    assert.equal((await status()).status,i===3?'failed':'retry_pending');
  }
  const count = limits.count;
  limits.count = 1;
  try { assert.equal((await api(b,'','POST',{url:url+'2'})).status,409); }
  finally { limits.count = count; }
});

test('separate worker process resumes durable job after exit', async () => {
  const owner = user();
  const { id } = await api(owner, '', 'POST', {url});
  const runWorker = require('node:util').promisify(require('node:child_process').execFile);
  const script = [
    "const mongoose = require('mongoose');",
    "const { claim, execute } = require('../src/services/repositoryService');",
    "const { mockGithub } = require('./mockGithub');",
    "mongoose.connect(process.env.TEST_URI).then(async () => {",
    "  const job = await claim();",
    "  if (process.argv[1] === 'resume') await execute(job, mockGithub());",
    "}).finally(() => mongoose.disconnect());"
  ].join('\n');
  const run = action => runWorker(process.execPath, ['-e', script, action], {
    cwd: __dirname, env: { ...process.env, TEST_URI: replica.getUri() }
  });
  await run('interrupt');
  assert.equal((await Job.findOne({repository:id})).status, 'processing');
  await Job.updateOne({repository:id}, {leaseExpiresAt:new Date(0)});
  await run('resume');
  assert.equal((await api(owner,'/'+id+'/status')).job.status, 'completed');
  assert.equal(await File.countDocuments({repository:id,indexStatus:'indexed'}), 2);
});

const {inspect}=require('../src/services/intelligence');
const {select,validate}=require('../src/services/explanationContext');
const explain=require('../src/services/explanationService');
const Explanation=require('../src/models/Explanation');
const ai=require('../src/services/aiService');
const originalAnalyze=ai.analyzeCode;
const fixture=(path,content)=>({path,content});
test('stack, evidence, structure and exact indexed totals',()=>{
  const info=inspect([fixture('package.json','{"dependencies":{"react":"1","express":"1"}}'),
    fixture('src/main.jsx','import React from "react"'),fixture('api/app.py','from flask import Flask'),
    fixture('pom.xml','<artifactId>spring-boot-starter-web</artifactId>'),fixture('api/Main.java','class Main {}')]);
  assert.deepEqual(info.technologies.map(t=>t.name),['React','Express','React','Flask','Maven','Spring Boot']);
  assert.equal(info.technologies[2].method,'Source import');
  assert.equal(info.indexed,5);
  assert.equal(info.source,3);
  assert.equal(info.directories.length,2);
  assert.equal(info.structure[1].group,'Entry points');
  assert.deepEqual(inspect([fixture('react.md','hi')]).technologies,[]);
});
test('bounded selection, secret exclusion and evidence validation',()=>{
  const context=select([fixture('.env','abc'),fixture('x.js','password="abcdefgh"'),fixture('a.pem','abc'),
    fixture('README.md','hello'),fixture('main.js','long source')],'main.js',[],{files:1,perFile:5,total:60});
  assert.deepEqual(context,[{evidence:'E01',path:'main.js',lines:['long ']}]);
  assert.deepEqual(select([fixture('.env','abc'),fixture('key.js','Bearer abcdefghijklmnop')]),[]);
  assert.throws(()=>validate({},'file',context));
  const value=require('./mockExplanation')({sourceCode:JSON.stringify(context),explanation:{systemInstruction:'Explain the file now'}});
  assert.ok(validate(value,'file',context));
  for(const bad of [{end:2},{path:'none'},{symbol:'invented'}]){
    const copy=structuredClone(value);
    Object.assign(copy.sections[0].references[0],bad);
    assert.throws(()=>validate(copy,'file',context));
  }
});
test('owned analysis, duplicate prevention, recovery, regeneration, refresh and cleanup',async()=>{
  const owner=user(), stranger=user();
  const root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub());
  const path=async()=>root+'/explanation?snapshot='+(await api(owner,root)).repository.snapshot;
  let endpoint=await path();
  assert.equal((await api(null,root+'/intelligence')).status,401);
  assert.equal((await api(owner,root+'/intelligence')).info.indexed,2);
  assert.equal((await api(stranger,root+'/intelligence')).status,404);
  for(const method of ['GET','POST']) assert.equal((await api(stranger,endpoint,method)).status,404);
  assert.equal((await api(owner,endpoint+'&kind=file&target=../a')).status,400);
  process.env.GEMINI_API_KEY='mock';
  ai.analyzeCode=require('./mockExplanation');
  const submit=()=>api(owner,endpoint,'POST');
  assert.deepEqual((await Promise.all([submit(),submit()])).map(x=>x.status).sort(),[202,409]);
  await Explanation.updateOne({user:owner},{status:'queued',due:new Date(0),attempts:0});
  await explain.runOne();
  const cached=(await api(owner,endpoint)).analysis;
  assert.equal(cached.status,'completed');
  assert.equal((await submit()).status,429);
  await Explanation.updateOne({user:owner},{requested:new Date(0)});
  await submit();
  ai.analyzeCode=()=>{throw Object.assign(new Error('private'),{statusCode:403});};
  await explain.runOne();
  const failed=(await api(owner,endpoint)).analysis;
  assert.equal(failed.status,'failed');
  assert.deepEqual(failed.result,cached.result);
  assert.ok(!failed.message.includes('private'));
  await api(owner,root+'/refresh','POST');
  await execute(await claim(),mockGithub());
  endpoint=await path();
  assert.deepEqual((await api(owner,endpoint)).analysis.result,cached.result);
  await api(owner,root+'/refresh','POST');
  await execute(await claim(),mockGithub({revision:'c'.repeat(40)}));
  assert.equal((await api(owner,endpoint)).status,409);
  endpoint=await path();
  assert.equal((await api(owner,endpoint)).analysis.status,'idle');
  await submit();
  assert.equal(await Explanation.countDocuments({user:owner}),1);
  await api(owner,root,'DELETE');
  assert.equal(await Explanation.countDocuments({user:owner}),0);
  for(let i=0;i<16;i++) assert.ok((await api(stranger,root+'/refresh','POST')).status>=400);
  assert.equal((await api(stranger,root+'/refresh','POST')).status,429);
});

const {architecture,validGraph,validFlow}=require('../src/services/architecture');
test('relative imports, index resolution, cycles, exports, dynamic and external packages',()=>{
  const graph=architecture([fixture('main.ts',"import './lib'; require('express'); import(name); require('./lost');"),
    fixture('lib/index.js',"export { default } from '../main';")]);
  assert.deepEqual(graph.edges.map(e=>e.kind),['internal','external','unresolved','unresolved','internal']);
  assert.equal(graph.edges[0].to,'lib/index.js');
  assert.equal(graph.edges[4].to,'main.ts');
  assert.ok(!validGraph(graph.nodes,[{...graph.edges[0],to:'unknown'}]));
  assert.equal(architecture([fixture('index.html','Hello')]).components.length,1);
});
test('library traces stay available alongside test routes',()=>{
  const graph=architecture([fixture('lib/index.js','function add(a,b){\n return a+b;\n}\nconst twice=n=>add(n,n);'),
    fixture('test/api.js',"app.get('/mock',(req,res)=>res.end());")]);
  assert.equal(graph.workflows[0].test,true);
  assert.deepEqual(graph.workflows.slice(1).map(w=>w.name),['Function · add','Function · twice']);
  assert.equal(graph.workflows[1].end,3);
  assert.equal(graph.workflows[1].steps[1].start,2);
});
test('route flow validation, true and false branches and graph bounds',()=>{
  const graph=architecture([fixture('app.js',"app.post('/save',(req,res)=>{if(req.body) return res.json(1); else return res.sendStatus(400)})")]);
  const [flow]=graph.workflows;
  assert.deepEqual(flow.edges.slice(-2).map(e=>e.branch),['True','False']);
  const imported=architecture([fixture('router.js', "import {load} from './service'; router.get('/all',load);"),fixture('service.js','export function load(){}')]);
  assert.equal(imported.workflows[0].steps[1].related,'service.js');
  flow.edges[0].to=45;
  assert.ok(!validFlow(flow,new Set(graph.nodes)));
  assert.equal(architecture([fixture('src.js',"require('x');".repeat(410))]).edges.length,400);
});

test('same revision with changed coverage invalidates evidence and configuration is explicit',async()=>{
  const owner=user();
  const root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub());
  const endpoint=root+'/explanation?snapshot='+(await api(owner,root)).repository.snapshot;
  delete process.env.GEMINI_API_KEY;
  assert.equal((await api(owner,endpoint,'POST')).status,202);
  await explain.runOne();
  assert.equal((await api(owner,endpoint)).analysis.provider,'local');
  await Explanation.updateOne({user:owner},{requested:new Date(0)});
  process.env.GEMINI_API_KEY='mock';
  ai.analyzeCode=require('./mockExplanation');
  await api(owner,endpoint,'POST');
  await explain.runOne();
  assert.ok((await api(owner,endpoint)).analysis.result);
  await api(owner,root+'/refresh','POST');
  await execute(await claim(),mockGithub({routes:true}));
  assert.equal(await Explanation.countDocuments({user:owner}),0);
  await api(owner,root,'DELETE');
});

test('Gemini request envelope, bounded output, excerpt offsets and provider errors',async()=>{
  const ctx=require('../src/services/explanationContext');
  const snippets=ctx.select([fixture('main.js','first\nsecond\nthird')],'main.js',[],ctx.limits,3);
  const explanation={systemInstruction:ctx.instructions('workflow'),responseJsonSchema:ctx.responseJsonSchema,maxOutputTokens:ctx.limits.output};
  const sourceCode=JSON.stringify(snippets);
  const client=ai.initializeClient();
  try {
    client.models.generateContent=async ({contents,config})=>{
      assert.equal(contents,sourceCode);
      assert.equal(config.maxOutputTokens,ctx.limits.output);
      assert.equal(config.responseJsonSchema.type,'object');
      assert.ok(config.abortSignal);
      const value=require('./mockExplanation')({sourceCode,explanation});
      return {text:JSON.stringify(value)};
    };
    const response=await originalAnalyze({sourceCode,explanation});
    assert.equal(ctx.validate(response,'workflow',snippets)[0].references[0].start,3);
    for(const status of [429,503]){
      client.models.generateContent=async()=>{throw Object.assign(new Error('private'),{status});};
      await assert.rejects(originalAnalyze({sourceCode,explanation}),err=>err.statusCode===status&&!err.message.includes('private'));
    }
  } finally {ai.clearClient();}
});


test('indexed static workspace without credentials or generation',async()=>{
  delete process.env.GEMINI_API_KEY;
  let calls=0;
  ai.analyzeCode=()=>{calls++;throw new Error('Unexpected provider access');};
  const owner=user(),root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub({routes:true}));
  const {info,graph}=await api(owner,root+'/intelligence');
  assert.equal(info.indexed,4);
  assert.equal(info.coverage,'partial');
  assert.equal(info.known,13);
  assert.ok(info.technologies.some(t=>t.name==='Express'&&t.method==='Source import'));
  assert.ok(graph.symbols.some(t=>t.name==='read'));
  assert.ok(graph.connections.length);
  const step=graph.workflows[0].steps[0];
  const tree=await api(owner,root+'/tree');
  const file=tree.files.find(f=>f.path===step.path);
  const source=(await api(owner,root+'/files/'+file._id)).file.content;
  assert.match(source.split('\n')[step.start-1],/router.get/);
  assert.equal(calls,0);
  await api(owner,root,'DELETE');
});

test('manifest, framework configuration, CommonJS handler and unresolved alias evidence',()=>{
  const info=inspect([fixture('requirements.txt','fastapi==1 # django'),fixture('pyproject.toml','dependencies = ["sqlalchemy"]'),
    fixture('Cargo.toml','[dependencies]\nactix-web="4"'),fixture('go.mod','require github.com/gin-gonic/gin v1'),
    fixture('composer.json','{"require":{"laravel/framework":"1"}}'),fixture('next.config.js','export default {}'),
    fixture('compose.yaml','services: {}'),fixture('build.gradle',"implementation 'org.springframework.boot:spring-boot-starter-web:1'")]);
  assert.deepEqual(info.technologies.map(t=>t.name),['FastAPI','SQLAlchemy','Cargo','Actix Web','Go modules','Gin','Laravel','Composer','Next.js','Docker','Gradle','Spring Boot']);
  const graph=architecture([fixture('routes.js',"const {action}=require('./logic');router.post('/x',auth,action);import('src/alias')"),fixture('logic.js','exports.action=()=>{}')]);
  assert.equal(graph.workflows[0].steps[2].related,'logic.js');
  assert.equal(graph.edges[1].kind,'unresolved');
});

test('real parser and SDK boundary apply identical validation on both models',async()=>{
  process.env.GEMINI_API_KEY='mock';
  ai.analyzeCode=originalAnalyze;
  const ctx=require('../src/services/explanationContext');
  const context=select([fixture('main.js','const x = 1;')]);
  const params={sourceCode:JSON.stringify(context),explanation:{systemInstruction:ctx.instructions('file'),responseJsonSchema:ctx.responseJsonSchema},
    validateResult:value=>validate(value,'file',context)};
  const valid=require('./mockExplanation')(params);
  const good={text:JSON.stringify(valid),candidates:[{finishReason:'STOP'}]};
  const client=ai.initializeClient();
  const primary=process.env.GEMINI_MODEL||'gemini-3.8-flash';
  const fallback=process.env.GEMINI_FALLBACK_MODEL||'gemini-3.5-flash-lite';
  let mode,models;
  client.models.generateContent=async({model,config})=>{
    models.push(model);
    assert.equal(config.httpOptions.retryOptions.attempts,1);
    if(mode==='ok'||(model===fallback&&!['both','quota'].includes(mode))) return good;
    if(typeof mode==='number') throw Object.assign(new Error('test'),{status:mode});
    if(mode==='quota') throw Object.assign(new Error('quota exceeded'),{status:429,headers:{'retry-after':'65'}});
    if(mode==='timeout') throw Object.assign(new Error('timeout'),{name:'AbortError'});
    if(mode==='empty') return {text:''};
    if(mode==='parse') return {text:'{'};
    if(mode==='short') return {...good,candidates:[{finishReason:'MAX_TOKENS'}]};
    const invalid=structuredClone(valid);
    if(mode==='heading') invalid.sections.reverse();
    else invalid.sections[0].references[0].evidence='E99';
    return {text:JSON.stringify(invalid)};
  };
  try {
    for(mode of ['ok',503,429,404,'timeout','empty','parse','short','heading','citation','both',403,400,'quota']) {
      models=[];
      const generate=client.models.generateContent;
      ai.clearClient();
      ai.initializeClient().models.generateContent=generate;
      if(['quota','both'].includes(mode)){
        await assert.rejects(ai.executeResilientAnalysis(params),e=>mode==='quota'?e.retryAfter===65000:mode==='both'?e.invalid:!e.isRetryable);
        assert.deepEqual(models,[primary,fallback]);
      } else {
        const result=await ai.executeResilientAnalysis(params);
        assert.equal(result.result[0].references[0].path,'main.js');
        assert.deepEqual(models,mode==='ok'?[primary]:[primary,fallback]);
      }
    }
    await assert.rejects(ai.executeResilientAnalysis(params),e=>e.defer&&e.retryAfter>0);
    assert.deepEqual(models,[primary,fallback]);
  } finally {ai.clearClient();}
});

test('local analysis survives restart without replay and failed regeneration preserves AI',async()=>{
  const owner=user(),root='/'+(await api(owner,'','POST',{url})).id;
  await execute(await claim(),mockGithub());
  const endpoint=root+'/explanation?snapshot='+(await api(owner,root)).repository.snapshot;
  const read=async()=>(await api(owner,endpoint)).analysis;
  ai.analyzeCode=()=>{throw Object.assign(new Error('unavailable'),{status:503});};
  await api(owner,endpoint,'POST');
  await Promise.all([explain.runOne(),explain.runOne()]);
  assert.equal((await read()).provider,'local');
  assert.equal((await api(owner,endpoint,'POST')).status,429);
  assert.equal(await Explanation.countDocuments({user:owner}),1);
  await Explanation.updateOne({user:owner},{due:new Date(0)});
  const script="const m=require('mongoose');require('../src/services/aiService').analyzeCode=require('./mockExplanation');m.connect(process.env.TEST_URI).then(()=>require('../src/services/explanationService').runOne()).finally(()=>m.disconnect())";
  await require('node:util').promisify(require('node:child_process').execFile)(process.execPath,['-e',script],{cwd:__dirname,env:{...process.env,TEST_URI:replica.getUri()}});
  assert.equal((await read()).provider,'local');
  await Explanation.updateOne({user:owner},{requested:new Date(0)});
  await api(owner,endpoint,'POST');
  const outage=ai.analyzeCode;
  ai.analyzeCode=require('./mockExplanation');
  await explain.runOne();
  ai.analyzeCode=outage;
  const cached=await read();
  assert.equal(cached.provider,'gemini');
  assert.equal(cached.status,'completed');
  await Explanation.updateOne({user:owner},{requested:new Date(0)});
  await api(owner,endpoint,'POST');
  await explain.runOne();
  await Explanation.updateOne({user:owner},{due:new Date(0)});
  await explain.runOne();
  assert.equal((await read()).status,'failed');
  assert.deepEqual((await read()).result,cached.result);
  assert.equal((await api(owner,root+'/intelligence')).info.indexed,2);
  await api(owner,root,'DELETE');
});
