// Simulate the importer on frozen subsets. Downloaded files remain in memory as text.
const {selectFiles,limits,sensitive,skip}=require('../src/services/githubService');
const {build,retrieve}=require('../src/services/retrieval');
const {architecture}=require('../src/services/architecture');
const demand=require('../src/services/onDemand');
const bytes=files=>files.reduce((n,f)=>n+f.size,0);
const stats={};
async function run(cases){
 for(const [repo,sha,paths,questions] of cases){
  const all=[];
  for(const path of paths.split(' ')){
    const r=await fetch('https://raw.githubusercontent.com/'+repo+'/'+sha+'/'+path,{redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error(repo+'/'+path+' '+r.status);
    const content=await r.text();
    all.push({path,content,size:Buffer.byteLength(content),type:'blob',mode:'100644'});
  }
  const half=[...all].sort((a,b)=>a.path.localeCompare(b.path)).slice(0,Math.ceil(all.length/2));
  for(const profile of ['default','tight'])for(const mode of ['alpha','legacy','previous','final','plus']){
    const s=stats[profile+' '+mode]??={n:0,h1:0,h3:0,h5:0,rr:0,neg:0,reject:0,falseEmpty:0,missing:0,indexHits:0,indexed:0,bytes:0,requests:0,extra:0,extraBytes:0,build:0,times:[]};
    const config=profile==='default'?limits:{...limits,files:half.length,bytes:bytes(half)};
    const budget={left:Math.max(0,config.requests-3)};
    const begin=performance.now();
    const {files,totalIndexedBytes}=await selectFiles(all,config,budget,{sha},async f=>{
      budget.left--;
      const {content}=all.find(a=>a.path===f.path);
      if(sensitive(content))return 'Possible secret';
      f.content=content;
    },async()=>{},mode==='plus'?'final':mode);
    const set=files.filter(f=>!f.skipReason);
    const index=build(set,architecture(set));
    s.build+=performance.now()-begin;
    s.bytes+=totalIndexedBytes;
    s.requests+=config.requests-budget.left;
    const cache=new Map();
    for(const [q,label] of questions){
      const now=performance.now();
      const hits=retrieve(index,q);
      let active=index;
      if(mode==='plus'){
        const pool=files.filter(f=>['File count limit','Storage limit','Request limit'].includes(f.skipReason)&&f.size<=65536);
        const f=demand.candidate(pool,index,q,hits);
        if(f&&!cache.has(f.path)&&cache.size<3){
          s.extra+=2;
          const item=all.find(a=>a.path===f.path);
          cache.set(f.path,sensitive(item.content)||skip(item,config)?null:item);
          if(cache.get(f.path))s.extraBytes+=item.size;
        }
        if(f&&cache.get(f.path))active=demand.merge(index,cache.get(f.path));
      }
      let matches=active===index?hits:retrieve(active,q);
      if(demand.unresolved(q,active).length)matches=matches.filter(m=>demand.requested(q).includes(m.path));
      const results=[...new Set(matches.map(m=>m.path))];
      s.times.push(performance.now()-now);
      if(!label){s.neg++;s.reject+=!results.length;continue}
      s.n++;
      if(!results.length)s.falseEmpty++;
      const rank=results.indexOf(label)+1;
      if(!index.chunks.some(c=>c.path===label))s.missing++;
      else {s.indexed++;s.indexHits+=rank>0}
      if(rank){s.rr+=1/rank;s.h1+=rank===1;s.h3+=rank<=3;s.h5+=rank<=5}
    }
  }
 }
 for(const [key,{times,...s}] of Object.entries(stats)){
   const n=times.length;
   console.log(key,JSON.stringify({...s,rr:s.rr/s.n,mean:times.reduce((a,b)=>a+b)/n,p95:times.sort((a,b)=>a-b)[Math.ceil(.95*n)-1]},(k,v)=>typeof v==='number'?+v.toFixed(4):v));
 }
}
run(require(process.argv.includes('--fresh')?'./fresh':process.argv.includes('--held')?'./heldOut':'./publicQuestions'))
.catch(e=>{console.error(e.message);process.exitCode=1});
