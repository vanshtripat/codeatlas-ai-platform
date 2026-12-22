const {architecture}=require('./architecture');
const mongoose=require('mongoose');
const {randomUUID}=require('node:crypto');
const Explanation=require('../models/Explanation');
const Repo=require('../models/Repository');
const File=require('../models/RepositoryFile');
const {RequestError}=require('./repositoryService');
const ai=require('./aiService');
const {limits,select,fields}=require('./explanationContext');
const {prepare}=require('./explanationEvidence');
const {inspect,eligible}=require('./intelligence');
const version=Explanation.version;

const scope=repo=>({user:repo.user,repository:repo._id});
const filesFor=repo=>File.find({...scope(repo),snapshot:repo.snapshot,indexStatus:'indexed'})
  .select('path +content').sort({path:1}).lean();

const recent=new Map();
async function overview(repo,selected,progress) {
  const key=[repo.user,repo._id,repo.snapshot].join(':');
  if(recent.has(key)) return recent.get(key);
  const files=selected||await filesFor(repo);
  await progress?.('Mapping architecture and detecting workflows',0);
  const {graph,schemas}=require('./wiki').analyze(files);
  for(const flow of graph.workflows) {
    const file=files.find(f=>f.path===flow.path);
    if(file && eligible(file)) {
      const lines=file.content.split(/\r\n?|\n/);
      for(const s of flow.steps) if(s.path===file.path)
        s.preview=lines.slice(s.start-1,Math.min(s.start+3,s.end)).join('\n').slice(0,360);
    }
  }
  await progress?.('Identifying technologies',0);
  const data={health:require('./health')(files,graph),info:inspect(files,repo,graph.edges),graph,snapshot:repo.snapshot};
  await progress?.('Building documentation',0);
  data.info.guide=require('./guide')(files,repo,data.info,graph);
  data.info.guide.schemas=schemas;
  data.info.guide.paths=require('./wiki').dataPaths(graph.workflows);
  if(recent.size>=4) recent.delete(recent.keys().next().value);
  recent.set(key,data);
  return data;
}
function present(job,allowGroq=false) {
  const {status,phase,message,result,provider,modelUsed,generated,due}=job||{};
  return {analysis:{status:status||'idle',phase,message,result,provider,modelUsed,generated,
    retryAt:status==='retry_pending'?due:null,configured:ai.available(allowGroq)}};
}
async function request(repo,query,generate,allowGroq=false) {
  if(repo.upload)throw new RequestError(403,'Private ZIPs use local analysis only.');
  const {kind='repository',target='',snapshot}=query;
  if(!repo.activeCommitSha||snapshot!==repo.snapshot) throw new RequestError(409,'Snapshot changed. Reload the repository.');
  if(typeof kind!=='string'||!Object.hasOwn(fields,kind)||typeof target!=='string'||target.length>1024||
    /(^|\/)\.\.?(\/|$)|[\\\x00-\x1f]|^\/|\/\//.test(target)||['repository','architecture'].includes(kind)!==!target)
    throw new RequestError(400,'Invalid analysis target.');
  const key={...scope(repo),commit:repo.activeCommitSha,version,kind,target};
  if(kind==='workflow' && (generate ? !(await overview(repo)).graph.workflows.some(w=>w.id===target) : !/^(?:[0-9]|1[0-9]|2[0-3])$/.test(target))) throw new RequestError(404,'Unknown workflow.');
  if(kind==='file') {
    const file=await File.findOne({...scope(repo),snapshot,path:target,indexStatus:'indexed'}).select('+content').lean();
    if(!file||!eligible(file)) throw new RequestError(404,'No eligible source found.');
  }
  if(!generate) return present(await Explanation.findOne(key).lean(),allowGroq);
  return mongoose.connection.transaction(async session=>{
    // Serialize admission with refresh and deletion, including the first insert.
    const locked=await Repo.updateOne({_id:repo._id,user:repo.user,snapshot},{$inc:{__v:1}},{session,timestamps:false});
    if(!locked.matchedCount) throw new RequestError(409,'Repository changed. Reload.');
    const job=await Explanation.findOne(key).session(session);
    if(job && ['queued','processing','retry_pending'].includes(job.status)) throw new RequestError(409,'Analysis in progress.');
    if(job && Date.now()-job.requested<30000) throw new RequestError(429,'Wait 30 seconds between requests for this explanation.');
    if(!job && await Explanation.countDocuments(scope(repo)).session(session)>=30) {
      const old=await Explanation.findOneAndDelete({...scope(repo),status:{$in:['completed','failed']}},{session,sort:{updatedAt:1}});
      if(!old) throw new RequestError(429,'Wait for pending explanations.');
    }
    const now=new Date();
    return present(await Explanation.findOneAndUpdate(key,{$set:{allowGroq,status:'queued',phase:'preparing',attempts:0,due:now,requested:now,message:''}},
      {session,upsert:true,returnDocument:'after'}));
  });
}

async function runOne() {
  const now=new Date();
  const due={due:{$lte:now},status:{$in:['queued','processing','retry_pending']}};
  await Explanation.updateMany({...due,attempts:{$gte:1}},{status:'failed',message:'Analysis was interrupted. Please try again.'});
  const token=randomUUID();
  const job=await Explanation.findOneAndUpdate({...due,attempts:{$lt:1},version},
    {$inc:{attempts:1},$set:{status:'processing',phase:'preparing',token,due:new Date(Date.now()+65000)}},{sort:{due:1},returnDocument:'after'});
  if(!job) return;
  const fence={_id:job._id,token,status:'processing'};
  let basic;
  try {
    const repo=await Repo.findOne({_id:job.repository,user:job.user,activeCommitSha:job.commit});
    if(!repo) throw {empty:true};
    const files=await filesFor(repo);
    const graph=architecture(files);
    const flow=job.kind==='workflow' && graph.workflows.find(w=>w.id===job.target);
    if(job.kind==='workflow'&&!flow) throw {empty:true};
    const target=flow?flow.path:job.target;
    const related=graph.edges.filter(e=>e.kind==='internal' && (e.from===target||e.to===target)).map(e=>e.from===target?e.to:e.from);
    const handlers=flow?flow.steps.map(s=>s.related).filter(Boolean):[];
    const neighbors=[...new Set([...handlers,...related])].slice(0,5);
    basic=()=>require('./basicExplanation')(repo,files,graph,job,flow);
    if(job.kind==='architecture') {
      const connected=graph.edges.filter(e=>e.kind==='internal').flatMap(e=>[e.from,e.to]);
      neighbors.push(...new Set(connected.slice(0,8)));
    }
    const context=select(files,target,neighbors,limits,flow?flow.steps[0].start:1);
    if(!context.length || (target && context[0].path!==target)) throw {empty:true};
    if(flow) context[0].lines=context[0].lines.slice(0,flow.end-flow.steps[0].start+1);
    const params=prepare(job.kind,context,files,graph,flow);
    // Use a smaller evidence set for the backup provider. Rebuild the
    // citation catalog from those exact excerpts so omitted IDs cannot pass.
    const prepareBackup=()=>{
      if(params.sourceCode.length<=6500)return params;
      const compact=select(files,target,neighbors,{...limits,files:Math.min(5,limits.files),perFile:Math.min(1200,limits.perFile),total:Math.min(3600,limits.total)},flow?flow.steps[0].start:1);
      if(!compact.length || (target && compact[0].path!==target))throw {empty:true};
      if(flow)compact[0].lines=compact[0].lines.slice(0,flow.end-flow.steps[0].start+1);
      return prepare(job.kind,compact,files,graph,flow);
    };
    const response=await ai.executeResilientAnalysis({repositoryRequest:true,allowGroq:job.allowGroq,...params,prepareBackup,
      requestTimeout:limits.timeout,deadline:now.getTime()+limits.budget,
      onPhase:async phase=>{
        const update=await Explanation.updateOne(fence,{phase});
        if(!update.matchedCount) throw new Error("Expired claim");
      },reviewId:String(job._id)});
    const result=response.result;
    await Explanation.updateOne(fence,{result,provider:response.provider,modelUsed:response.modelUsed,generated:new Date(),status:'completed',message:''});
  } catch(err) {
    if(err.providerFailure&&basic){
      if(job.result && job.provider!=='local'){
        await Explanation.updateOne(fence,{status:'failed',message:'AI is temporarily unavailable. Your earlier explanation is shown below.'});
        return;
      }
      const result=basic();
      if(result.length){
        await Explanation.updateOne(fence,{status:'completed',result,provider:'local',modelUsed:'',generated:new Date(),message:''});
        return;
      }
    }
    await Explanation.updateOne(fence,{status:'failed',message:err.empty?'No safe context available.':'Could not prepare this explanation. Please try again.'});
  }
}
function start(interval=2000) {
  const running=new Set();
  let chatFirst=0;
  async function dispatch() {
    const tasks=[runOne,require('./chatService').runOne,require('./reports').runOne];
    const first=chatFirst;
    chatFirst=(chatFirst+1)%tasks.length;
    for(let i=0;i<tasks.length;i++) await tasks[(first+i)%tasks.length]();
  }
  const timer=setInterval(()=>{
    if(running.size>=limits.workers) return;
    const work=dispatch().catch(()=>console.error('Explanation worker unavailable.')).finally(()=>running.delete(work));
    running.add(work);
  },interval);
  return async()=>{clearInterval(timer);await Promise.all(running);};
}
function clear(user,id) {
  for(const k of recent.keys()) if(k.startsWith(user+':'+id+':')) recent.delete(k);
}
module.exports={clear,overview,request,start,runOne};
