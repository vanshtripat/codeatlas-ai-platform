const router = require('express').Router();
const { protect } = require('../middleware/authMiddleware');
const Repo = require('../models/Repository');
const File = require('../models/RepositoryFile');
const { parseUrl, limits } = require('../services/githubService');
const { enqueue, remove, RequestError } = require('../services/repositoryService');

const buckets = new Map();
setInterval(() => buckets.clear(), 60000).unref();
router.use(protect, (req, res, next) => {
  const key = req.userId + req.method;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (count > (req.method === 'GET' ? 180 : 15)) return res.status(429).json({ success: false, message: 'Too many requests. Retry in a minute.' });
  next();
});

const route = handler => async (req, res, next) => {
  try {
    if (Object.values(req.params).some(value => !/^[a-f0-9]{24}$/i.test(value)))
      throw new RequestError(400, 'Invalid identifier.');
    const data = await handler(req, req.userId, req.params.id);
    res.status(req.method === 'POST' ? 202 : 200).json({ success: true, ...data });
  } catch (err) {
    if (err.code === 11000) err = new RequestError(409, 'Import conflict. Reload your repositories.');
    if (!(err instanceof RequestError)) return next(err);
    res.status(err.status).json({ success: false, message: err.message });
  }
};

const job = { path: 'job', select: 'currentStage status processed total safeError nextRetryAt active' };
async function owned(user, id) {
  const repo = await Repo.findOne({ user, _id: id }).populate({ ...job, match: { user } }).lean();
  if (!repo) throw new RequestError(404, 'Repository not found.');
  // populate reads the job separately. Publication may commit between the two reads.
  if(repo.job?.status==='completed') {
    const published=await Repo.findOne({user,_id:id,job:repo.job._id}).lean();
    if(published) return {...published,job:repo.job};
    throw new RequestError(409,'Repository changed. Reload.');
  }
  return repo;
}

let uploads=0;
router.post('/upload',(req,res,next)=>{
  if(uploads>=limits.workers)return res.status(429).json({message:'Another upload is processing. Retry shortly.'});
  uploads++;
  let released=false;
  const release=()=>{if(!released){uploads--;released=true;}};
  res.once('finish',release).once('close',release);
  next();
},require('express').raw({type:'application/zip',limit:limits.archive,inflate:false}),route(async(req,user)=>{
  const name=req.query.name;
  if(typeof name!=='string'||!/^[-a-z0-9_. ]{1,100}\.zip$/i.test(name)||!Buffer.isBuffer(req.body))
    throw new RequestError(400,'Choose a ZIP with a simple filename.');
  const revision=require('node:crypto').createHash('sha256').update(req.body).digest('hex').slice(0,40);
  try{
    const upload=await require('../services/archive').unpack(req.body,async()=>{},revision);
    return {id:await enqueue(user,{upload:true,owner:'ZIP',name,fullName:'ZIP/'+name.toLowerCase(),defaultBranch:'Private ZIP'},null,upload)};
  }catch(e){
    if(e instanceof require('../services/githubService').ImportError)throw new RequestError(400,e.message);
    throw e;
  }
}));
router.post('/:id/cancel',route(async(_,user,id)=>{
  await require('../models/RepositoryJob').updateOne({user,repository:id,active:true},
    {active:false,status:'cancelled',currentStage:'Import cancelled',completedAt:new Date(),nextRetryAt:null});
}));
router.post('/', route(async (req, user) => {
  const parsed = parseUrl(req.body?.url);
  if (!parsed) throw new RequestError(400, 'Enter a public https://github.com/owner/repository URL.');
  return { id: await enqueue(user, parsed) };
}));
router.get('/', route(async (req, user) => {
  const { page = '1', limit = '100' } = req.query;
  if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v)) || Number(limit) > 100)
    throw new RequestError(400, 'Invalid pagination.');
  const repositories = await Repo.find({ user }).select('-slot -snapshot').sort({ updatedAt: -1 })
    .skip((page - 1) * limit).limit(Number(limit)).populate({ ...job, match: { user } }).lean();
  return { repositories, limits: { files: limits.files, bytes: limits.bytes, count: limits.count } };
}));
router.get('/:id', route(async (_, user, id) => ({ repository: await owned(user, id) })));
router.get('/:id/status', route(async (_, user, id) => ({ job: (await owned(user, id)).job })));
router.get('/:id/tree', route(async (_, user, id) => {
  const { snapshot } = await owned(user, id);
  const files = snapshot ? await File.find({ user, repository: id, snapshot }).select('path size indexStatus skipReason').sort({ path: 1 }).lean() : [];
  return { files, snapshot };
}));
router.get('/:id/files/:fileId', route(async (req, user, id) => {
  const repo=await owned(user,id);
  const snapshot=repo.snapshot;
  let file=snapshot && await File.findOne({user,repository:id,snapshot,_id:req.params.fileId}).select('+content').lean();
  if(file && file.indexStatus!=='indexed')
    file=req.query.revision===snapshot?await require('../services/onDemand').load(repo,file):null;
  if (!file) throw new RequestError(404, 'Source unavailable for this snapshot. Temporary files may need to be fetched again.');
  return { file };
}));
router.post('/:id/refresh', route(async (_, user, id) => ({ id: await enqueue(user, null, id) })));
router.delete('/:id', route(async (_, user, id) => { await remove(user, id); }));
const intelligence = require('../services/explanationService');
router.get('/:id/intelligence', route(async (_, user, id) => intelligence.overview(await owned(user,id))));
for (const method of ['get','post']) {
  router[method]('/:id/explanation', route(async (req,user,id) =>
    intelligence.request(await owned(user,id), req.query, method === 'post', req.get('X-Allow-Groq')==='true')));
}
router.get('/:id/dependencies',route(async(req,user,id)=>{
  const repo=await owned(user,id);
  if(!repo.snapshot || req.query.snapshot!==repo.snapshot) throw new RequestError(409,'Reload the snapshot.');
  const {graph}=await intelligence.overview(repo);
  const dependencies=require('../services/explore')(graph,req.query.path);
  if(!dependencies) throw new RequestError(404,'Unknown file.');
  return {dependencies,coverage:repo.coverage};
}));
require('../controllers/chatController')(router,route,owned);
const reports=require('../services/reports');
router.get('/:id/reports',route(async(_,user,id)=>({reports:await reports.list(await owned(user,id))})));
router.post('/:id/reports',async(req,res,next)=>{
  try{
    if(/^[a-f0-9]{24}$/.test(req.params.id)&&await Repo.exists({_id:req.params.id,user:req.userId,upload:true}))
      return res.status(403).json({message:'Private ZIPs use local analysis only.'});
    next();
  }catch(e){next(e);}
},route(async(req,user,id)=>reports.submit(await owned(user,id),req.body||{},req.get('X-Allow-Groq')==='true')));
router.delete('/:id/reports/:reportId',route(async(req,user,id)=>reports.remove(await owned(user,id),req.params.reportId)));
module.exports = router;
