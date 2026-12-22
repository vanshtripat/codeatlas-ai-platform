const {randomUUID}=require('node:crypto');
const mongoose=require('mongoose');
const Conversation=require('../models/Conversation');
const Repo=require('../models/Repository');
const File=require('../models/RepositoryFile');
const {RequestError}=require('./repositoryService');
const {sensitive}=require('./githubService');
const {build,retrieve}=require('./retrieval');
const {generate}=require('./chatAnswer');
const demand=require('./onDemand');
const cache=new Map();
const scope=repo=>({user:repo.user,repository:repo._id});
const key=(repo,id)=>({...scope(repo),_id:id});
const configured=require('./aiService').available;
function clear(user,id) {
  demand.clear(user,id);
  for(const k of cache.keys()) if(k.startsWith(user+':'+id+':')) cache.delete(k);
}
async function index(repo) {
  const id=[repo.user,repo._id,repo.snapshot,repo.activeCommitSha].join(':');
  if(cache.has(id)) return cache.get(id);
  const pending=(async()=>{
    const {graph}=await require('./explanationService').overview(repo);
    const files=await File.find({...scope(repo),snapshot:repo.snapshot,indexStatus:'indexed'})
      .select('path language +content').sort({path:1}).limit(500).lean();
    return build(files,graph,{...scope(repo),snapshot:repo.snapshot,commit:repo.activeCommitSha});
  })();
  if(cache.size>=2) cache.delete(cache.keys().next().value);
  cache.set(id,pending);
  try {return await pending;} catch(e){cache.delete(id);throw e;}
}
function current(repo,snapshot) {
  if(!repo.snapshot || !repo.activeCommitSha || repo.snapshot!==snapshot)
    throw new RequestError(409,'Snapshot changed. Start a new conversation.');
}
async function search(repo,{question,context=''},history=[],diagnostics={}) {
  if(typeof question!=='string'||!question.trim()||question.length>800||sensitive(question)||
     typeof context!=='string'||context.length>1100||sensitive(context))
    throw new RequestError(400,'Use a question of 1–800 characters without credentials and a valid context.');
  const base=await index(repo);
  const hits=retrieve(base,question,context,history);
  if(!hits) throw new RequestError(400,'Unknown context.');
  const expanded=await demand.supplement(repo,base,question,hits).catch(()=>null);
  const active=expanded||base;
  const missing=demand.unresolved(question,active);
  diagnostics.partial=!expanded||!!missing.length;
  diagnostics.missing=missing;
  const matches=active===base?hits:retrieve(active,question,context,history);
  if(!missing.length)return matches;
  diagnostics.unavailable=true;
  // Never substitute a similar filename for an explicitly missing path.
  return matches.filter(m=>demand.requested(question).includes(m.path));
}
async function create(repo,snapshot) {
  current(repo,snapshot);
  return mongoose.connection.transaction(async session=>{
    const lock=await Repo.updateOne({_id:repo._id,user:repo.user,snapshot},{$inc:{__v:1}},{session,timestamps:false});
    if(!lock.matchedCount) throw new RequestError(409,'Reload this repository.');
    if(await Conversation.countDocuments(scope(repo)).session(session)>=12)
      throw new RequestError(409,'Delete an old conversation first (limit 12).');
    const chat=await new Conversation({...scope(repo),commit:repo.activeCommitSha,snapshot}).save({session});
    return {id:chat._id};
  });
}
async function load(repo,id) {
  const chat=await Conversation.findOne(key(repo,id)).lean();
  if(!chat) throw new RequestError(404,'Conversation not found.');
  return chat;
}
async function detail(repo,id) {
  const chat=await load(repo,id);
  const stale=chat.snapshot!==repo.snapshot||chat.commit!==repo.activeCommitSha;
  if(!stale && chat.turns.length) {
    const {chunks}=await index(repo);
    for(const t of chat.turns) for(const m of t.matches)
      m.preview=chunks.find(c=>c.path===m.path&&c.start===m.start&&c.end===m.end)?.body.slice(0,700);
  }
  return {turns:chat.turns,stale,active:!!chat.active&&!stale};
}
const memory=(chat,i)=>chat.turns.slice(Math.max(0,i-2),i).map(t=>t.question.slice(0,350));
async function submit(repo,id,body={}) {
  const chat=await load(repo,id);
  current(repo,chat.snapshot);
  const {question,context='',requestId,retry}=body;
  if(typeof requestId!=='string'||!/^[a-f\d-]{36}$/i.test(requestId)) throw new RequestError(400,'Invalid request ID.');
  const i=chat.turns.findIndex(t=>t.requestId===requestId);
  if(i>=0 && (!retry || chat.turns[i].status!=='failed')) return {requestId};
  if(retry && i<0) throw new RequestError(404,'Unknown request.');
  if(chat.active || (i<0 && chat.turns.length>=20)) throw new RequestError(409,'Wait for completion or start another conversation.');
  const turn=i<0?{question,context,requestId,createdAt:new Date()}:chat.turns[i];
  const diagnostics={};
  const matches=await search(repo,turn,memory(chat,i<0?chat.turns.length:i),diagnostics);
  turn.matches=matches.slice(0,4).map(({path,start,end,evidence})=>({path,start,end,evidence}));
  turn.allowGroq=body.allowGroq===true;
    turn.partial=diagnostics.partial;
  turn.missing=diagnostics.missing;
  turn.status=diagnostics.unavailable?'unavailable':!matches.length?'empty':!repo.upload&&configured(turn.allowGroq)?'queued':'failed';
  const update=i<0?{$push:{turns:turn},$set:chat.turns.length?{}:{title:question.slice(0,60)}}:{$set:{['turns.'+i]:turn}};
  if(turn.status==='queued') Object.assign(update.$set,{active:requestId,due:new Date(),attempts:0});
  update.$inc={__v:1};
  const result=await Conversation.updateOne({...key(repo,id),__v:chat.__v,active:null},update);
  if(!result.matchedCount && !await Conversation.exists({...key(repo,id),'turns.requestId':requestId}))
    throw new RequestError(409,'Conversation changed. Reload.');
  return {requestId};
}
async function runOne() {
  const token=randomUUID();
  const chat=await Conversation.findOneAndUpdate({due:{$lte:new Date()}},
    {$set:{token,due:new Date(Date.now()+180000)},$inc:{attempts:1}},
    {sort:{due:1},returnDocument:'after'}).lean();
  if(!chat) return;
  const i=chat.turns.findIndex(t=>t.requestId===chat.active);
  const turn=chat.turns[i], fence={_id:chat._id,token};
  const save=(status,fields={},delay=0)=>Conversation.updateOne(fence,{
    $set:{['turns.'+i]:{...turn,status,...fields},...(delay?{due:new Date(Date.now()+delay)}:{})},
    ...(!delay && {$unset:{due:1,active:1,token:1}}),$inc:{__v:1}});
  try {
    const repo=await Repo.findOne({_id:chat.repository,user:chat.user,snapshot:chat.snapshot,activeCommitSha:chat.commit}).lean();
    if(!repo||repo.upload||chat.attempts>1||!configured(turn.allowGroq)) return save('failed');
    const history=memory(chat,i);
    const diagnostics={};
    const evidence=await search(repo,turn,history,diagnostics);
    turn.partial=diagnostics.partial;
    turn.missing=diagnostics.missing;
    turn.matches=evidence.slice(0,4).map(({path,start,end,evidence})=>({path,start,end,evidence}));
    if(diagnostics.unavailable)return save('unavailable');
    if(!evidence.length) return save('empty');
    const response=await generate(turn.question,history,turn.context,evidence,{
      allowGroq:turn.allowGroq,reviewId:String(chat._id),onPhase:async phase=>{
        const r=await Conversation.updateOne(fence,{['turns.'+i+'.status']:phase});
        if(!r.matchedCount) throw new Error('Expired claim');
      }});
    await save('completed',{...response.result,provider:response.provider,model:response.modelUsed});
  } catch(e) {
    await save('failed');
  }
}
module.exports={create,search,submit,detail,runOne,clear,current,
  list:repo=>Conversation.find(scope(repo)).select('title snapshot commit updatedAt').sort({updatedAt:-1}).limit(12).lean(),
  async remove(repo,id){
    if(!(await Conversation.deleteOne(key(repo,id))).deletedCount) throw new RequestError(404,'Conversation not found.');
  }};
