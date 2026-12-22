const {build,retrieve}=require('../src/services/retrieval');
const {architecture}=require('../src/services/architecture');
const {smartOrder,priority,sensitive,promote}=require('../src/services/githubService');
const bytes=files=>files.reduce((n,f)=>n+f.size,0);
async function evaluate(cases){
  const stats={};
  const demand=require('../src/services/onDemand');
  for(const [repo,sha,paths,questions] of cases){
    const files=[];
    for(const path of paths.split(' ')){
      const r=await fetch('https://raw.githubusercontent.com/'+repo+'/'+sha+'/'+path,{redirect:'error',signal:AbortSignal.timeout(20000)});
      if(!r.ok) throw new Error(repo+'/'+path+' '+r.status);
      const content=await r.text(),size=Buffer.byteLength(content);
      if(size>131072) throw new Error('oversized');
      files.push({path,content,size});
    }
    files.sort((a,b)=>a.path.localeCompare(b.path));
    const half=files.slice(0,Math.ceil(files.length/2));
    const sets={available:files,half};
    const known=new Set(files.map(f=>f.path));
    for(const [mode,order] of [['legacyImport',[...files].sort((a,b)=>priority(a.path)-priority(b.path))],['smartImport',smartOrder(files)]]){
      const picked=[];
      for(const [i,f] of order.entries()){
        if(sensitive(f.content)||picked.length>=half.length||bytes(picked)+f.size>bytes(half))continue;
        picked.push(f);
        if(mode==='smartImport'&&picked.length<=8)promote(order,i,f,known);
      }
      sets[mode]=picked;
    }
    {
      const smart=[];
      const order=smartOrder(files);
      for(const [i,f] of order.entries()) if(smart.length<half.length&&bytes(smart)+f.size<=bytes(half)){
        smart.push(f);
        if(smart.length<=8&&!sensitive(f.content))promote(order,i,f,known);
      }
      sets.smart=smart;sets.demand=smart;
    }
    for(const [name,set] of Object.entries(sets)){
      const s=stats[name]??={files:0,bytes:0,ms:0,build:0,n:0,h1:0,h3:0,h5:0,rr:0,missing:0,filtered:0,rejected:0,falseEmpty:0,neg:0};
      s.files+=set.length;s.bytes+=bytes(set);
      const begin=performance.now(),index=build(set,architecture(set));
      s.build+=performance.now()-begin;
      for(const [q,label] of questions){
        const start=performance.now();

        const extra=name==='demand'&&files.find(f=>!set.includes(f)&&!sensitive(f.content)&&f.size<=65536&&demand.requested(q).includes(f.path));
        const active=extra?demand.merge(index,extra):index;
        if(extra){s.extra=(s.extra||0)+1;s.extraBytes=(s.extraBytes||0)+extra.size}
        const results=[...new Set(retrieve(active,q).map(e=>e.path))];
        s.ms+=performance.now()-start;
        if(!label){s.neg++;s.rejected+=!results.length;continue}
        s.n++;
        if(extra?.path!==label&&!set.some(f=>f.path===label))s.missing++;
        else if(!active.chunks.some(c=>c.path===label))s.filtered++;
        else if(!results.length)s.falseEmpty++;
        const rank=results.indexOf(label)+1;
        if(rank){s.rr+=1/rank;s.h1+=rank===1;s.h3+=rank<=3;s.h5+=rank<=5}
        if(process.argv.includes('--details')&&name==='available')console.log(q,rank,results[0]);
      }
    }
  }
  for(const [name,s] of Object.entries(stats))console.log(name,JSON.stringify({...s,rr:s.rr/s.n,ms:s.ms/(s.n+s.neg)}));
}
evaluate(require(process.argv.includes('--held')?'./heldOut':'./publicQuestions')).catch(e=>{console.error(e.message);process.exitCode=1});
