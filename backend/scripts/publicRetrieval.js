// Frozen paths from the public importer's indexed subset. Never load source as modules.
const cases=require('./publicQuestions');
const {architecture}=require('../src/services/architecture');
const {build,retrieve}=require('../src/services/retrieval');
async function evaluate(){
  const scores=[[],[]];
  for(const [name,sha,paths,queries] of cases){
    const files=[];
    for(const path of paths.split(' ')){
      const res=await fetch('https://raw.githubusercontent.com/'+name+'/'+sha+'/'+path,{redirect:'error',signal:AbortSignal.timeout(20000)});
      if(!res.ok) throw new Error(name+' '+path+' '+res.status);
      const content=await res.text();
      if(Buffer.byteLength(content)>131072) throw new Error('Unexpected file size');
      files.push({path,content});
    }
    files.sort((a,b)=>a.path.localeCompare(b.path));
    for(const [i,set] of [files,files.slice(0,Math.ceil(files.length/2))].entries()){
      const index=build(set,architecture(set));
      console.log(name,sha,set.length,index.chunks.length);
      for(const [query,path] of queries){
        const start=performance.now();
        const results=[...new Set(retrieve(index,query).map(m=>m.path))];
        const rank=results.indexOf(path)+1;
        scores[i].push({ms:performance.now()-start,rank,path,empty:!results.length});
        console.log(query,path,rank,results.slice(0,2));
      }
    }
  }
  for(const rows of scores){
    const pos=rows.filter(r=>r.path);
    console.log({count:pos.length,hit3:pos.filter(r=>r.rank&&r.rank<=3).length,hit5:pos.filter(r=>r.rank&&r.rank<=5).length,
      mrr:pos.reduce((n,r)=>n+(r.rank?1/r.rank:0),0)/pos.length,emptyNeg:rows.filter(r=>!r.path&&r.empty).length,
      meanMs:rows.reduce((n,r)=>n+r.ms,0)/rows.length});
  }
}
evaluate().catch(e=>{console.error(e.message);process.exitCode=1});
