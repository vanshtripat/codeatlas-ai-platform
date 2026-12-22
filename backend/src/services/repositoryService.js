const Explanation = require('../models/Explanation');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Repo = require('../models/Repository');
const File = require('../models/RepositoryFile');
const Job = require('../models/RepositoryJob');
const { snapshot, limits, ImportError } = require('./githubService');

async function initialize() {
  await Promise.all([require('../models/Report').init(),require('../models/Conversation').init(), Explanation.init(), Repo.init(), File.init(), Job.init()]);
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function freeSlot(query, count, message) {
  const used = new Set(await query.distinct('slot'));
  for (let i = 0; i < count; i++) if (!used.has(i)) return i;
  throw new RequestError(409, message);
}

function enqueue(user, parsed, id, upload) {
  return mongoose.connection.transaction(async session => {
    let repo = await Repo.findOne(id ? { user, _id: id } : { user, fullName: parsed.fullName }).session(session);
    if (!repo && id) throw new RequestError(404, 'Repository not found.');
    if(id && repo.upload) throw new RequestError(400,'Upload a new ZIP to index another version.');
    if (repo && !id) throw new RequestError(409, 'Already imported. Open the repository to refresh it.');
    const slot = await freeSlot(Job.find({ user, active: true }).session(session), limits.perUser, 'Wait for your current import to finish.');
    if (!repo) {
      if(await Repo.countDocuments({}).session(session).limit(40)>=40)
        throw new RequestError(409,'Repository capacity reached. Delete an old import first.');
      const index = await freeSlot(Repo.find({ user }).session(session), limits.count, 'Repository limit reached. Delete a repository first.');
      repo = new Repo({ ...parsed, user, slot: index });
    }
    if(id)await Job.deleteMany({user,repository:repo._id,active:false},{session});
    const job = new Job({ user, repository: repo._id, slot, jobType: id ? 'refresh' : 'import' });
    repo.job = job._id;
    if(upload){
      const snapshot=randomUUID();
      Object.assign(repo,upload.fields,{snapshot,lastImportedAt:new Date()});
      Object.assign(job,{active:false,status:'completed',completedAt:new Date(),currentStage:'ZIP indexed'});
      await File.insertMany(upload.files.map(file=>({...file,user,repository:repo._id,snapshot})),{session,ordered:true});
    }
    await repo.save({ session });
    await job.save({ session });
    return repo._id;
  });
}

function remove(user, id) {
  return mongoose.connection.transaction(async session => {
    const repo = await Repo.findOneAndDelete({ user, _id: id }, { session });
    if (!repo) throw new RequestError(404, 'Repository not found.');
    await require('../models/Report').deleteMany({user,repository:id},{session});
    await require('../models/Conversation').deleteMany({ user, repository: id }, { session });
    require('./chatService').clear(user,id);
    require('./explanationService').clear(user,id);
    await Explanation.deleteMany({ user, repository: id }, { session });
    await Job.deleteMany({ user, repository: id }, { session });
    await File.deleteMany({ user, repository: id }, { session });
  });
}

const lease = () => new Date(Date.now() + 90000);
async function claim() {
  const now = new Date();
  const expired = { status: 'processing', leaseExpiresAt: { $lte: now } };
  await Job.updateMany({ ...expired, active: true, $expr: { $gte: ['$attempts', '$maxAttempts'] } },
    { active: false, status: 'failed', currentStage: 'Import failed', safeError: 'Worker interrupted repeatedly.', completedAt: now });
  return Job.findOneAndUpdate({ active: true, $or: [
    { status: 'queued' }, expired, { status: 'retry_pending', nextRetryAt: { $lte: now } }
  ], $expr: { $lt: ['$attempts', '$maxAttempts'] } }, {
    $inc: { attempts: 1 }, $set: { leaseExpiresAt: lease(), claimToken: randomUUID(),
      currentStage: 'Fetching repository metadata', status: 'processing', processed: 0,
      total: null, nextRetryAt: null, safeError: null }
  }, { sort: { createdAt: 1 }, returnDocument: 'after' });
}

async function execute(job, request) {
  const { user, repository, claimToken } = job;
  const owner = { _id: repository, user, job: job._id };
  const fence = () => ({ _id: job._id, user, claimToken, active: true, status: 'processing', leaseExpiresAt: { $gt: new Date() } });
  async function progress(currentStage, processed, total) {
    const result = await Job.updateOne(fence(), { currentStage, processed, total, leaseExpiresAt: lease() });
    if (!result.matchedCount) throw new Error('Lost lease');
  }
  try {
    const repo = await Repo.findOne(owner);
    if (!repo) return;
    const { files, fields } = await snapshot(repo, progress, request);
    const lastImportedAt=new Date();
    const intelligence=require('./explanationService');
    intelligence.clear(user,repository);
    if(fields.indexedFileCount){
      const selected=files.filter(f=>f.indexStatus==='indexed').sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));
      await intelligence.overview({...repo.toObject(),...fields,snapshot:claimToken,lastImportedAt},selected,progress);
    }
    // No GitHub calls inside the transaction. A lost claim or deletion rolls back every write.
    await mongoose.connection.transaction(async session => {
      const done = await Job.updateOne(fence(), {
        active: false, status: 'completed', completedAt: new Date(), processed: files.length,
        currentStage: fields.coverage === 'partial' ? 'Partial import' : 'Import completed'
      }, { session });
      if (!done.matchedCount) return;
      const result = await Repo.updateOne(owner, { ...fields, snapshot: claimToken, lastImportedAt }, { session });
      if (!result.matchedCount) throw new Error('Repository removed');
      // Partial refreshes can change the available evidence even at the same SHA.
      const previous = await File.find({ user, repository, indexStatus:'indexed' }).session(session).select('path').lean();
      const indexed = files.filter(file=>file.indexStatus==='indexed').map(file=>file.path);
      const changed = JSON.stringify(previous.map(f=>f.path).sort()) !== JSON.stringify(indexed.sort());
      const stale = changed ? {} : {$or:[{commit:{$ne:fields.activeCommitSha}}, {version:{$ne:Explanation.version}}]};
      await Explanation.deleteMany({ user, repository, ...stale }, { session });
      await File.deleteMany({ user, repository }, { session });
      if (files.length) await File.insertMany(files.map(file => ({ ...file, user, repository, snapshot: claimToken })), { session, ordered: true });
    });
    require('./chatService').clear(user,repository);
    // The new guide is already cached under the unique claim token.
  } catch (error) {
    const known = error instanceof ImportError;
    const retry = job.attempts < job.maxAttempts && (!known || error.retryAt);
    await Job.updateOne(fence(), {
      status: retry ? 'retry_pending' : 'failed', active: Boolean(retry),
      currentStage: retry ? (error.rateLimited ? 'Waiting for GitHub rate limit' : 'Waiting to retry') : 'Import failed',
      nextRetryAt: retry ? error.retryAt || new Date(Date.now() + 15000) : null,
      completedAt: retry ? null : new Date(),
      safeError: known ? error.message : 'Unable to store this snapshot.'
    });
  }
}

function startWorker(interval = 2000, request) {
  let running = 0;
  const timer = setInterval(async () => {
    if (running >= limits.workers) return;
    running++;
    try {
      const job = await claim();
      if (job) await execute(job, request);
    } catch {
      console.error('Repository worker unavailable. Will retry.');
    } finally {
      running--;
    }
  }, interval);
  return async () => {
    clearInterval(timer);
    while(running) await new Promise(resolve=>setTimeout(resolve,100));
  };
}

module.exports = { initialize, enqueue, remove, claim, execute, startWorker, RequestError };
