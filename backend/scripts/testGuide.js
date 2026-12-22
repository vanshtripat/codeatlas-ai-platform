const assert=require('node:assert/strict');
const {architecture}=require('../src/services/architecture');
const {inspect}=require('../src/services/intelligence');
const guide=require('../src/services/guide');
const fixtures=require('./workspaceFixtures');
const {selectFiles,limits}=require('../src/services/githubService');
function analyze(sources){
  const files=Object.entries(sources).map(([path,content])=>({path,content}));
  const graph=architecture(files);
  const data=guide(files,{},inspect(files,{},graph.edges),graph);
  const flow=[...graph.workflows].sort((a,b)=>b.score-a.score)[0];
  for(const f of graph.workflows)for(const step of f.steps){
    assert(step.start>0 && step.start<=step.end && step.end<=sources[step.path].split('\n').length);
    assert(step.why);
  }
  for(const ref of [...data.reading,...data.setup,...data.operations,...data.technologies,...data.simple.links])
    assert(Object.hasOwn(sources,ref.path),ref.path);
  return {data,flow};
}
assert.equal(analyze({'README.md':'> ### A small tool for organizing community events.'}).data.facts[0],'A small tool for organizing community events.');
const api=analyze(fixtures.express);
assert.equal(api.flow.name,'GET /books/:id');
assert.deepEqual(api.data.env,['PORT']);
assert.equal(api.flow.steps[1].related,'middleware/log.js');
assert.deepEqual(api.flow.edges.slice(-2).map(e=>e.branch),['True','False']);
assert(api.flow.steps.some(s=>s.label==='Send HTTP 404'));
assert(api.data.simple.links.some(e=>e.from==='API'&&e.to==='Services'));
assert(api.data.technologies.some(t=>t.name==='Mongoose'&&t.method==='Source import'&&t.declared==='package.json'));
assert.equal(api.data.features.length,3);
assert.deepEqual(api.data.setup.map(s=>s.command),['npm install','npm run start']);
const ui=analyze(fixtures.react);
assert.equal(ui.flow.title,'Display the first screen');
assert.equal(ui.flow.steps.at(-1).related,'src/App.jsx');
assert(!ui.data.technologies.some(t=>t.name==='Express'));
const library=analyze({
  'README.md':'# Example\n\n[![CI][badge]][url]\n\nA [small](https://example.org/) library for people who need to round a price.\n\n```sh\nnpm install && run-untrusted\n```',
  'package.json':'{"main":"lib/index.js","dependencies":{"redis":"1"}}',
  'lib/index.js':'module.exports = function round(price) { return Math.round(price); }',
  'test/demo.js':"app.get('/example',(req,res)=>res.end())"
});
assert(library.data.facts[0].startsWith('A small library'));
assert(library.data.technologies.some(t=>t.name==='Redis'&&t.method==='Declared dependency'));
assert.equal(library.flow.name,'Function · round');
assert(library.flow.exported);
assert.deepEqual(library.data.setup,[]);
assert(!JSON.stringify(library.data).includes('https://example.org'));
assert.equal(analyze({'data.txt':'No source'}).flow,undefined);
assert.equal(analyze({}).data.operations.length,0);
async function bounded(){
  const items=['z.js','README.md','package.json','src/main.js','src/auth.js','routes/one.js','src/more.js'].map(path=>({path,type:'blob',mode:'100644',size:600}));
  const result=await selectFiles(items,{...limits,files:6},{left:10},{sha:'a'.repeat(40)},async f=>{f.content='';return null},async()=>{},'final');
  assert.deepEqual(result.files.slice(0,2).map(f=>f.path),['README.md','package.json']);
  assert.equal(result.indexedFileCount,6);
  console.log('Static guide, evidence, workflow ranking, branches and indexing checks passed');
}
bounded().catch(e=>{console.error(e);process.exitCode=1});
