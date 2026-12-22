const { isUtf8 } = require('node:buffer');
const { createHash } = require('node:crypto');

function limit(key, fallback, ceiling) {
  const value = Number(process.env['REPO_' + key]);
  return Number.isInteger(value) && value > 0 ? Math.min(value, ceiling) : fallback;
}
const limits = {
  archive: limit('ARCHIVE_BYTES', 12582912, 25165824), expanded: limit('EXPANDED_BYTES', 50331648, 100663296),
  timeout: limit('TIMEOUT_MS', 30000, 60000),
  files: limit('FILES', 200, 500), fileBytes: limit('FILE_BYTES', 131072, 524288),
  bytes: limit('BYTES', 2097152, 8388608), count: limit('COUNT', 10, 100),
  perUser: limit('PER_USER', 1, 4), workers: limit('WORKERS', 2, 8),
  tree: limit('TREE', 3000, 10000), requests: limit('REQUESTS', 203, 503)
};

class ImportError extends Error {
  constructor(message, retryAt = null, rateLimited = false) {
    super(message);
    this.retryAt = retryAt;
    this.rateLimited = rateLimited;
  }
}
function parseUrl(url) {
  const match = typeof url === 'string' && url.length < 200 &&
    /^https:\/\/github\.com\/([a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38})\/([a-z0-9._-]+)\/?$/i.exec(url);
  const name = match && match[2].replace(/\.git$/i, '');
  if (!name || name.length > 100 || /^\.+$|\.git$/i.test(name)) return null;
  const fullName = (match[1] + '/' + name).toLowerCase();
  return { owner: match[1], name, fullName, githubUrl: 'https://github.com/' + fullName };
}

function sha(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) throw new ImportError('Invalid GitHub snapshot identifier.');
  return value;
}

async function readJson(response, max) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > max) throw new ImportError('GitHub response exceeds the import size limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

function client(repo, budget, request) {
  const { fullName } = parseUrl(repo.githubUrl);
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'CodeAtlas' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  return async function get(path, max = 1048576) {
    if (budget.reset) throw new ImportError('Waiting for GitHub rate limit.', budget.reset, true);
    if (!budget.left) throw new ImportError('GitHub request budget exhausted.');
    budget.left--;
    try {
      const res = await request('https://api.github.com/repos/' + fullName + path, {
        headers, redirect: 'manual', signal: AbortSignal.timeout(15000)
      });
      const remaining = res.headers.get('x-ratelimit-remaining');
      const delay = Number(res.headers.get('retry-after'));
      if (!res.ok) {
        let secondary = false;
        if (res.status === 403 && res.body) {
          const body = await readJson(res, 65536).catch(() => ({}));
          secondary = /rate limit/i.test(body.message);
        } else await res.body?.cancel();
        if (res.status === 409 && path.startsWith('/commits/')) return null;
        if (res.status === 429 || (res.status === 403 && (remaining === '0' || delay || secondary))) {
          const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
          const when = Math.max(Date.now() + (delay || 60) * 1000, remaining === '0' ? reset + 1000 : 0);
          throw new ImportError('Waiting for GitHub rate limit.', new Date(when), true);
        }
        if (res.status >= 500 || res.status === 408) throw new Error();
        throw new ImportError(res.status === 404 ? 'Public repository or snapshot not found.' :
          'GitHub declined the request. Check the public URL and server access.');
      }
      if (remaining === '0') {
        budget.left = 0;
        budget.reset = new Date(Math.max(Date.now() + 60000, Number(res.headers.get('x-ratelimit-reset')) * 1000 + 1000));
      }
      return await readJson(res, max);
    } catch (e) {
      if (e instanceof ImportError) throw e;
      throw new ImportError('GitHub temporarily unavailable.', new Date(Date.now() + 15000));
    }
  };
}

const priority = path => {
  if (/(^|\/)(readme[^/]*|package.json|pyproject.toml|requirements.txt|go.mod|cargo.toml|pom.xml|build.gradle|composer.json|(?:docker-)?compose\.ya?ml|dockerfile)$/i.test(path)) return 0;
  if (/(^|\/)(index|main|app|server|.*\.config)\./i.test(path)) return 1;
  return /(^|\/)(routes?|controllers?|services?|models?|components?|tests?)\//i.test(path) ? 2 : 3;
};
// Weighted round-robin across workspaces. Score metadata only, before fetching blobs.
function smartOrder(entries){
  const groups=new Map();
  function score({path,size}) {
    let value=[100,90,71,51][priority(path)];
    if(/^readme\b/i.test(path))value=120;
    if(/(^|\/)(src|lib|api|middleware|auth|core|pages|handlers)\//i.test(path)) value+=13;
    if(/(^|\/)(config|settings|bootstrap|startup|program|application|manage|__main__)\./i.test(path))value+=25;
    if(/\.(md|rst|mdx)$/i.test(path))value+=15;
    if(/(^|\/)(examples?|fixtures?|samples?|\.github|benchmarks?)(\/|\.)/i.test(path))value-=25;
    if(/(^|\/)(tests?|spec|__tests__)\/|\.(spec|test)\./i.test(path))value-=10;
    if(/\.d\.ts$/.test(path))value-=12;
    return value-Math.min(12,Math.floor((size||0)/8192));
  }
  const compare=(a,b)=>b.score-a.score||a.entry.path.localeCompare(b.entry.path);
  for(const entry of entries){
    const parts=entry.path.split('/');
    const group=parts.length===1?'':parts.slice(0,/^(apps|packages|services)$/.test(parts[0])?2:1).join('/');
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push({entry,score:score(entry)});
  }
  const rows=[];
  for(const group of groups.values()) group.sort(compare).forEach((row,i)=>{
    row.score-=Math.min(32,i*7);rows.push(row);
  });
  return rows.sort(compare).map(r=>r.entry);
}
// Keep the first three workspace picks intact and promote at most two direct imports.
function promote(entries,position,file,paths){
  if(file.size>65536||! /\.[cm]?[jt]sx?$/.test(file.path))return;
  const {architecture,resolve}=require('./architecture');
  const targets=new Set();
  for(const edge of architecture([file]).edges){
    const {to}=resolve(file.path,edge.specifier,paths);
    if(to)targets.add(to);
    if(targets.size===2)break;
  }
  let slot=Math.max(3,position+1);
  for(const path of targets){
    const i=entries.findIndex(e=>e.path===path);
    if(i<=slot)continue;
    entries.splice(slot++,0,entries.splice(i,1)[0]);
  }
}
function sensitive(content) {
  return /-----BEGIN [\w ]*PRIVATE KEY-----|gh[pousr]_[\w]{20}|gsk_[A-Za-z0-9_-]{16,}|github_pat_|AKIA[A-Z0-9]{16}|AIza[\w-]{30}|(?:password|api[_-]?key|secret|token)["']?\s*[:=]\s*["']?[\w./+-]{8}|:\/\/[^/\s:]+:[^/\s]+@/i.test(content) || /(?:bearer|basic)\s+[\w.=-]{12}|sk-[\w-]{16}|(?:password|secret|token|api[_-]?key)["\x27]?\s*[:=]\s*["\x27][^"\x27\n]{3,}|eyJ[\w-]+\.eyJ[\w-]+\./i.test(content);
}
function skip(entry, config) {
  const { path, size, mode, type } = entry;
  if (type !== 'blob' || !['100644', '100755'].includes(mode)) return 'Link or submodule';
  if (/(^|\/)(node_modules|dist|build|vendor|target|coverage|out|__pycache__|\.git|\.next|venv|\.venv)(\/|$)|\.min\.|\.generated\.|(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i.test(path)) return 'Generated or dependency';
  if (/(^|\/)(\.env|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|.*(?:credentials?|secrets?|private[-_]?key|service[-_]?account))|\.(pem|pfx|key|jks|p12)$/i.test(path)) return 'Sensitive filename';
  if (!Number.isSafeInteger(size) || size < 0 || size > config.fileBytes) return 'File size limit';
  if (!/(\.(js|jsx|mjs|cjs|ts|tsx|py|rb|rs|go|php|cs|java|kt|swift|scala|c|cc|cpp|h|hpp|vue|svelte|css|scss|html|xml|json|mdx?|txt|rst|toml|ya?ml|sql|sh|gradle)|(^|\/)(go\.mod|readme|makefile|dockerfile))$/i.test(path)) return 'Unsupported format';
}

async function source(get, file) {
  // Archive manifests lack Git object IDs for entries skipped before decompression.
  const path=file.blobSha?'/git/blobs/'+sha(file.blobSha):
    '/contents/'+file.path.split('/').map(encodeURIComponent).join('/')+'?ref='+sha(file.commitSha);
  const blob=await get(path,file.size*2+8192);
  if(!file.blobSha){
    if(blob.type!=='file'||blob.path!==file.path||blob.size!==file.size)throw new ImportError('Unexpected source metadata.');
    file.blobSha=sha(blob.sha);
  }
  const bytes = Buffer.from(blob.content || '', 'base64');
  const digest = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  if (blob.encoding !== 'base64' || digest !== file.blobSha || bytes.length !== file.size)
    throw new ImportError('GitHub file integrity check failed.');
  if (!isUtf8(bytes) || bytes.includes(0)) return 'Binary file';
  const content = bytes.toString('utf8');
  if (sensitive(content)) return 'Possible secret';
  if (content.startsWith('version https://git-lfs.github.com/')) return 'Git LFS pointer';
  file.content = content;
  file.lineCount = content ? content.split('\n').length : 0;
  return null;
}

async function snapshot(repo, progress, request = fetch, config = limits) {
  const budget = { left: config.requests };
  const get = client(repo, budget, request);
  const meta = await get('');
  if (meta.private !== false || meta.visibility !== 'public') throw new ImportError('Only public repositories are supported.');
  const branch = meta.default_branch;
  if (typeof branch !== 'string' || !branch || /^\.+$/.test(branch)) throw new ImportError('Invalid default branch.');
  const commit = await get('/commits/' + encodeURIComponent(branch));
  // Older test transports emulate Git trees. Production always uses the archive path.
  if(request===fetch || !meta.legacyTreeFixture){
    if(!commit)throw new ImportError('No commit available to import.');
    const revision=sha(commit.sha);
    if(config.requests<3)throw new ImportError('GitHub request budget exhausted.');
    const {download,unpack}=require('./archive');
    await progress('Downloading source archive',0);
    const buffer=await download(parseUrl(repo.githubUrl).fullName,revision,request,config);
    await progress('Finding important files',0);
    const result=await unpack(buffer,progress,revision,config);
    result.fields.defaultBranch=branch;
    result.fields.topics=Array.isArray(meta.topics)?meta.topics.filter(t=>typeof t==='string'&&/^[a-z0-9-]{1,50}$/.test(t)&&!sensitive(t)).slice(0,15):[];
    result.fields.homepage=typeof meta.homepage==='string'&&/^https?:\/\/[\w.-]+(?:\/[\w./-]*)?$/.test(meta.homepage)&&!sensitive(meta.homepage)?meta.homepage.slice(0,240):'';
    result.fields.description=typeof meta.description==='string'&&!sensitive(meta.description)?meta.description.slice(0,500):'';
    return result;
  }
  await progress('Reading repository tree', 0);
  if (!commit && meta.size !== 0) throw new ImportError('GitHub could not resolve the default branch.');
  const tree = commit ? await get('/git/trees/' + sha(commit.commit.tree.sha) + '?recursive=1', 12 * 1024 * 1024) : { tree: [] };
  let truncated = Boolean(tree.truncated || tree.tree.length > config.tree);
  const candidates = tree.tree.slice(0, config.tree).filter(entry => {
    if (entry.type === 'tree') return false;
    if (!entry.path || entry.path.length > 1024 || entry.path.split('/').length > 60 || /(^|\/)\.{1,2}(\/|$)|[\x00-\x1f\\]/.test(entry.path)) {
      truncated = true;
      return false;
    }
    return true;
  });
  const {files,totalIndexedBytes,indexedFileCount}=await selectFiles(candidates,config,budget,commit,
    file=>source(get,file),progress,process.env.REPO_SMART_INDEX==='false'?'legacy':'final');
  return { files, fields: {
    defaultBranch: branch,
    description: typeof meta.description==='string' && !sensitive(meta.description) ? meta.description.slice(0,500) : '',
    topics: Array.isArray(meta.topics)?meta.topics.filter(t=>typeof t==='string' && /^[a-z0-9-]{1,50}$/.test(t) && !sensitive(t)).slice(0,15):[],
    homepage: typeof meta.homepage==='string' && /^https?:\/\/[\w.-]+(?:\/[\w./-]*)?$/.test(meta.homepage) && !sensitive(meta.homepage)?meta.homepage.slice(0,240):'', activeCommitSha: commit ? sha(commit.sha) : null,
    coverage: truncated || indexedFileCount < files.length ? 'partial' : 'complete', truncated,
    fileCount: files.length, skippedFileCount: files.length - indexedFileCount, indexedFileCount, totalIndexedBytes
  }};
}
// Start from workspace diversity. When budgets bind, reserve early slots
// for implementation files and avoid spending most of the budget on one guide.
function balanced(entries,config){
  const ordered=smartOrder(entries);
  // Reserve space for the main guide and project definitions under import pressure.
  const priorityDocs=ordered.filter(e=>priority(e.path)===0 && e.size<=config.bytes)
    .sort((a,b)=>Number(!/^readme\b/i.test(a.path))-Number(!/^readme\b/i.test(b.path)) ||
      a.path.split('/').length-b.path.split('/').length);
  const reserved=new Set(priorityDocs.slice(0,Math.max(1,Math.min(8,Math.floor(config.files/3)))));
  ordered.sort((a,b)=>Number(reserved.has(b))-Number(reserved.has(a)));
  if(entries.length<=config.files && entries.reduce((n,e)=>n+e.size,0)<=config.bytes)return ordered;
  const code=/\.(?:[cm]?[jt]sx?|py|rb|rs|go|php|cs|java|kt|swift|scala|c|cc|cpp|hpp?|vue|svelte|sql|sh)$/i;
  const implementation=e=>code.test(e.path)&&!/(^|\/)(test[s]?|examples?|fixtures?|benchmarks?)\/|\.test\.|\.spec\.|\.d\.ts$/i.test(e.path);
  // For small libraries with little source competition retain the mixed order.
  if(entries.filter(implementation).length<=2)return ordered;
  const score=e=>{
    if(reserved.has(e))return -1;
    const cost=e.size/Math.max(config.bytes,1);
    if(implementation(e))return cost>.65?2:0;
    if(priority(e.path)===0&&cost<.2)return 1;
    return code.test(e.path)?3:4;
  };
  return ordered.sort((a,b)=>score(a)-score(b));
}

async function selectFiles(candidates,config,budget,commit,read,progress,mode){
  const smart=['previous','final'].includes(mode);
  const eligible=candidates.filter(e=>!skip(e,config));
  const paths=new Set(eligible.map(e=>e.path));
  const ordered=mode==='final'?balanced(eligible,config):mode==='previous'?smartOrder(eligible):
    mode==='alpha'?eligible.sort((a,b)=>a.path.localeCompare(b.path)):eligible.sort((a,b)=>priority(a.path)-priority(b.path)||a.path.localeCompare(b.path));
  const entries=ordered.concat(candidates.filter(e=>skip(e,config)));
  const files = [];
  let totalIndexedBytes = 0, indexedFileCount = 0;
  await progress('Indexing source files', 0, entries.length);
  for (const entry of entries) {
    const file = { path: entry.path, size: entry.size, language: entry.path.split('.').pop(),
      blobSha: entry.sha, commitSha: commit.sha };
    file.skipReason = skip(entry, config) ||
      (indexedFileCount >= config.files && 'File count limit') ||
      (totalIndexedBytes + entry.size > config.bytes && 'Storage limit') ||
      (!budget.left && 'Request limit') || await read(file);
    file.indexStatus = file.skipReason ? 'skipped' : 'indexed';
    if (!file.skipReason) {
      totalIndexedBytes += file.size;
      indexedFileCount++;
      if(smart&&indexedFileCount<=8)promote(entries,files.length,file,paths);
    }
    files.push(file);
    if (!file.skipReason || files.length % 100 === 0) await progress('Indexing source files', files.length, entries.length);
  }
  return {files,totalIndexedBytes,indexedFileCount};
}
module.exports = { selectFiles, promote, priority, smartOrder, client, source, skip, sensitive, parseUrl, snapshot, limits, ImportError };
