const assert=require('node:assert/strict');
const {smartOrder}=require('../src/services/githubService');
const {architecture}=require('../src/services/architecture');
const {build,retrieve,terms}=require('../src/services/retrieval');
const order=smartOrder(['examples/main.js','frontend/src/app.ts','backend/server.js','README.md','backend/main.js','backend/index.js','backend/routes/auth.js'].map(path=>({path}))).map(f=>f.path);
assert.equal(order[0],'README.md');
assert(order.slice(0,4).some(p=>p.startsWith('frontend/')));
assert(order.slice(0,4).some(p=>p.startsWith('backend/')));
assert.deepEqual(terms('CacheStore.loadItem/a_b-cd/parse_HTTPHeader'),['cache','store','load','item','cd','parse','http','header']);
const files=[{path:'src/store.js',content:"import './login';\nexport class CacheStore {}"},
  {path:'src/login.js',content:"import './store';\nexport function loadSession(){ return new CacheStore() }"},
  {path:'src/tokens.js',content:"import './login';\nexport function sessionToken(){}"},
  {path:'src/large.py',content:'def compute():\n'+'    # iteration\n'.repeat(64)+'    return uniqueResult\n'}];
const queue=['src/store.js','a.js','b.js','c.js','src/login.js'].map(path=>({path}));
require('../src/services/githubService').promote(queue,0,files[0],new Set(queue.map(f=>f.path)));
assert.equal(queue[3].path,'src/login.js');
const index=build(files,architecture(files));
assert.equal(retrieve(index,'Find loadSession')[0].path,'src/login.js');
assert.equal(retrieve(index,'Explain src/store.js')[0].path,'src/store.js');
const hits=retrieve(index,'CacheStore session token');
assert(hits.some(e=>e.path==='src/tokens.js'));
assert.equal(new Set(hits.map(e=>e.path+e.start)).size,hits.length);
assert.deepEqual(retrieve(index,'How is Kubernetes configured?','file:src/store.js'),[]);
const excerpt=retrieve(index,'uniqueResult')[0];
assert(excerpt.start<=65&&excerpt.end>=66);
assert.equal(excerpt.text.split('\n')[66-excerpt.start].trim(),'return uniqueResult');
const ctx=require('../src/services/explanationContext');
const examples=['docs/a.md','docs/b.md','main.js'].map(path=>({path,content:'text'}));
assert.equal(ctx.select(examples)[1].path,'main.js');
const {candidate}=require('../src/services/onDemand');
for(const [q,path] of [['authentication','auth.ts'],['database connection','db.py'],['state management','store.js'],['API endpoints','routes.rb'],['application startup','main.go'],['registration','signup.js']]){
  assert.equal(candidate([{path}],index,q,[])?.path,path);
}
assert.equal(candidate([{path:'auth.ts'}],index,'weather',[]),null);
async function rateLimit(){
  const demand=require('../src/services/onDemand');
  const repo={user:'owner',_id:'repo',snapshot:'v1',activeCommitSha:'a'.repeat(40),githubUrl:'https://github.com/example/project'};
  const file={user:repo.user,repository:repo._id,snapshot:repo.snapshot,commitSha:repo.activeCommitSha,
    path:'src/main.js',size:10,indexStatus:'skipped',skipReason:'Storage limit'};
  let calls=0;
  const request=async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'60'}})};
  for(const _id of ['first','second'])assert.equal(await demand.load(repo,{...file,_id},request),null);
  assert.equal(calls,1);
  demand.clear(repo.user,repo._id);
}
rateLimit().then(()=>console.log('Retrieval quality checks passed')).catch(e=>{console.error(e);process.exitCode=1});
