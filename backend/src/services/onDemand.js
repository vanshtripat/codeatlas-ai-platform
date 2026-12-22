const {client,source,skip,limits,sensitive}=require('./githubService');
const {eligible}=require('./intelligence');
const File=require('../models/RepositoryFile');
const Repo=require('../models/Repository');
const {architecture}=require('./architecture');
const {build}=require('./retrieval');
const reasons=['File count limit','Storage limit','Request limit'];
const cache=new Map();
let resume=0;
function limit(key,max){
  const n=Number(process.env[key]);
  return Number.isInteger(n)&&n>0?Math.min(n,max):max;
}
function clear(user,id){
  for(const k of cache.keys()) if(k.startsWith(user+':'+id+':')){clearTimeout(cache.get(k).timer);cache.delete(k)}
}
async function load(repo,file,request=fetch){
  if(repo.upload)return null;
  const now=Date.now();
  // Only these skip reasons occur after the original tree mode and type checks.
  if(process.env.REPO_ON_DEMAND==='false'||!repo.snapshot||!repo.user||!repo._id||!/^([a-f0-9]{40})$/.test(repo.activeCommitSha)||
    file.indexStatus!=='skipped'||!reasons.includes(file.skipReason)||file.commitSha!==repo.activeCommitSha||
    String(file.user)!==String(repo.user)||String(file.repository)!==String(repo._id)||file.snapshot!==repo.snapshot||
    sensitive(file.path)||skip({...file,type:'blob',mode:'100644'},limits)||file.size>limit('REPO_DEMAND_BYTES',65536))return null;
  const prefix=[repo.user,repo._id,repo.snapshot,repo.activeCommitSha].join(':')+':';
  const id=prefix+file._id;
  for(const [k,row] of cache)if(row.expires<=now)cache.delete(k);
  if(cache.has(id))return cache.get(id).pending;
  if(resume>now||cache.size>=12||[...cache.keys()].filter(k=>k.startsWith(repo.user+':')).length>=6||[...cache.keys()].filter(k=>k.startsWith(prefix)).length>=limit('REPO_DEMAND_FILES',3))return null;
  const row={expires:now+300000};
  cache.set(id,row);
  row.pending=(async()=>{
    try{
      const get=client(repo,{left:2},request);
      const meta=await get('');
      if(meta.private!==false||meta.visibility!=='public')return null;
      const copy={...file};
      if(await source(get,copy)||!eligible(copy)||cache.get(id)!==row)return null;
      if(!await Repo.exists({_id:repo._id,user:repo.user,snapshot:repo.snapshot,activeCommitSha:file.commitSha}))return null;
      return copy;
    }catch(e){
      if(e.rateLimited)resume=Math.max(resume,+e.retryAt);
      return null;
    }
  })();
  row.timer=setTimeout(()=>{if(cache.get(id)===row)cache.delete(id)},300000);
  row.timer.unref();
  return row.pending;
}
const {terms}=require('./retrieval');
const topics=[
  'auth authentication login signin authenticate session registration register signup',
  'database db connection connect mongoose mongodb',
  'api endpoint endpoints routes route router routing',
  'startup entry main index server bootstrap app',
  'state store redux context reducer',
  'configuration config settings', 'controllers controller', 'services service'
].map(s=>s.split(' '));
function requested(question){
  const paths=question.match(/[\w@.-]+(?:\/[\w@.-]+)*\.[a-zA-Z0-9]{1,10}\b/g)||[];
  return [...new Set(paths.filter(path=>!/^res\.json$/i.test(path)&&
    (path.includes('/')||skip({path:'x.'+path.split('.').pop(),type:'blob',mode:'100644',size:1},limits)!=='Unsupported format')))].slice(0,5);
}
function unresolved(question,index){
  return requested(question).filter(p=>!index.chunks.some(c=>c.path===p||(!p.includes('/')&&c.path.endsWith('/'+p))));
}
function candidate(files,index,question,hits){
  const paths=unresolved(question,index);
  if(paths.length){
    const exact=files.find(f=>paths.includes(f.path));
    if(exact)return exact;
    const partial=files.filter(f=>paths.some(p=>!p.includes('/')&&f.path.endsWith('/'+p)));
    return partial.length===1?partial[0]:null;
  }
  if(requested(question).length||hits.length>=3)return null;
  const words=new Set(terms(question));
  const groups=topics.filter(group=>group.some(t=>words.has(t)));
  if(!groups.length)return null;
  const score=path=>{
    const names=terms(path.split('/').pop()),all=terms(path);
    let n=0;
    for(const group of groups){
      if(group.some(t=>names.includes(t)))n+=4;
      else if(group.some(t=>all.includes(t)))n+=2;
    }
    return n+names.filter(t=>words.has(t)&&t.length>2).length;
  };
  // A login match alone does not cover a second topic such as database setup.
  const covered=group=>hits.some(h=>terms(h.path).some(t=>group.includes(t)));
  if(groups.every(covered))return null;
  const imports=new Set(index.graph.edges.map(e=>e.specifier?.split('/').pop()?.split('.')[0]).filter(Boolean));
  return files.map(file=>({file,n:score(file.path)+(imports.has(file.path.split('/').pop().split('.')[0])?2:0)}))
    .filter(r=>r.n>=4).sort((a,b)=>b.n-a.n||a.file.size-b.file.size||a.file.path.localeCompare(b.file.path))[0]?.file;
}
async function supplement(repo,index,question,hits){
  const missing=unresolved(question,index);
  if(!missing.length&&(repo.coverage==='complete'||requested(question).length||hits.length>=3||
      !topics.some(group=>terms(question).some(t=>group.includes(t)))))return index;
  const files=await File.find({user:repo.user,repository:repo._id,snapshot:repo.snapshot,
    commitSha:repo.activeCommitSha,indexStatus:'skipped',skipReason:{$in:reasons},
    size:{$lte:limit('REPO_DEMAND_BYTES',65536)}}).sort({path:1}).limit(limits.tree).lean();
  const file=candidate(files,index,question,hits);
  if(!file)return missing.length?null:index;
  const copy=await load(repo,file);
  if(!copy)return null;
  return merge(index,copy,{user:repo.user,repository:repo._id,snapshot:repo.snapshot,commit:file.commitSha});
}
function merge(index,copy,revision){
  const extra=build([copy],architecture([copy]),revision);
  const chunks=[...extra.chunks,...index.chunks];
  const freq=new Map();
  for(const c of chunks)for(const t of c.tf.keys())freq.set(t,(freq.get(t)||0)+1);
  return {...index,chunks,average:chunks.reduce((n,c)=>n+c.length,0)/chunks.length||1,freq,graph:{...index.graph,nodes:[...index.graph.nodes,copy.path]}};
}
module.exports={candidate,unresolved,merge,supplement,requested,clear,load};
