const assert=require('node:assert/strict');
const chat=require('../src/services/chatService');
const demand=require('../src/services/onDemand');
const files=[{path:'src/auth.js',content:'export function login() {}'}];
require('../src/services/explanationService').overview=async()=>({graph:require('../src/services/architecture').architecture(files)});
const File=require('../src/models/RepositoryFile');
File.find=()=>({select(){return this},sort(){return this},limit(){return this},lean:async()=>files});
const repo={user:'owner',_id:'repo',snapshot:'v1',activeCommitSha:'a'.repeat(40),coverage:'partial'};
async function run(){
  const real=demand.supplement;
  demand.supplement=async()=>null;
  const diagnostics={};
  const matches=await chat.search(repo,{question:'How does login work?'},[],diagnostics);
  assert.equal(matches[0]?.path,'src/auth.js');
  assert(diagnostics.partial);
  assert.deepEqual(await chat.search(repo,{question:'Explain missing/login.js'}),[]);
  demand.supplement=real;
  repo.githubUrl='https://github.com/example/demo';
  const file={user:repo.user,repository:repo._id,commitSha:repo.activeCommitSha,snapshot:repo.snapshot,
    indexStatus:'skipped',skipReason:'Storage limit',path:'src/database.ts',size:40,blobSha:'b'.repeat(40)};
  File.find=()=>({sort(){return this},limit(){return this},lean:async()=>[file]});
  for(const status of ['network','timeout',404,503,429]){
    demand.clear(repo.user,repo._id);
    let calls=0;
    global.fetch=async()=>{
      calls++;
      if(status==='timeout')throw new DOMException('Timeout','TimeoutError');
      if(status==='network')throw Error('offline');
      if(calls===1)return Response.json({private:false,visibility:'public'});
      return new Response(null,{status});
    };
    const info={};
    const found=await chat.search(repo,{question:'login database connection'},[],info);
    assert.equal(found[0]?.path,'src/auth.js');
    assert(info.partial);
    assert(calls>0);
  }
  console.log('Preservation passed');
}
run().catch(e=>{console.error(e);process.exitCode=1});
