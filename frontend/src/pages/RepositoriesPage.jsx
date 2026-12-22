import Upload from '../components/Upload';
import Intelligence, { Explanation, SourceLink } from '../components/Intelligence';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { repositoryRequest } from '../services/api';

function useRepositories(path = '') {
  const { token } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const reload = () => setVersion(v => v + 1);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const deadline=Date.now()+10*60*1000;
    async function load() {
      if(Date.now()>deadline)return setError('Automatic updates paused. Reload to check progress.');try {
        const next = await repositoryRequest(token, path, 'GET', undefined, controller.signal);
        if (controller.signal.aborted) return;
        setData(next);
        if ((next.repositories || [next.repository]).some(r => r.job?.active || (r.job?.status==='completed'&&!r.lastImportedAt)))
          timer = setTimeout(load, 2000);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e.status === 401) return;
        else setError(e.message);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, path, version]);

  async function act(url, method, body, done) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await repositoryRequest(token, url, method, body);
      if (done) done(result);
      else reload();
    } catch (e) {
      if (e.status === 401) return;
      else setError(e.message);
    } finally { setBusy(false); }
  }
  const notice = error ? <div role="alert" className="problem">{error} <button className="action" onClick={() => { setError(''); reload(); }}>Reload</button></div>
    : !data && <p role="status">Loading repositories…</p>;
  return { data, notice, act, busy };
}

function Status({ repo }) {
  const { job } = repo;
  return <>
    <div role="status" className={'status ' + (job.active ? 'wait' : job.status === 'failed' ? 'problem' : '')}>
      {job.active && <progress aria-label="Import progress" max={job.total || 1} value={job.total ? job.processed : undefined}/>}
      {job.currentStage}
      {job.active && job.total > 0 && ' · ' + job.processed + ' / ' + job.total + ' processed'}
      {job.nextRetryAt && ' · ' + new Date(job.nextRetryAt).toLocaleString()}
    </div>
    {job.safeError && !job.active && <p>{job.safeError}</p>}
    {repo.lastImportedAt && <p>
      {job.status !== 'completed' && 'Previous snapshot · '}
      {repo.indexedFileCount} of {repo.fileCount} files indexed · {repo.coverage} coverage
      {repo.truncated && ' · Tree truncated. Some paths are missing.'}
    </p>}
  </>;
}

function Actions({ repo, state, detail }) {
  const navigate = useNavigate();
  const path = '/' + repo._id;
  function remove() {
    if (window.confirm('Delete ' + repo.fullName + ' and all its indexed files?'))
      state.act(path, 'DELETE', undefined, detail ? () => navigate('/repositories', { replace: true }) : undefined);
  }
  return <div className="actions">
    {!detail && <Link className="action" to={'/repositories' + path}>Open</Link>}
    {repo.job.active && <button className="action" onClick={()=>state.act(path+'/cancel','POST')}>Cancel import</button>}
    {!repo.upload && <button className="action" disabled={state.busy || repo.job.active}
      onClick={() => state.act(path + '/refresh', 'POST')}>Refresh</button>}
    <button className="action danger" disabled={state.busy} onClick={remove}>Delete</button>
  </div>;
}

export function RepositoryActivity() {
  const { data, notice } = useRepositories();
  return <section className="activity">
    <div className="bar"><h2>Repositories {data && '(' + data.repositories.length + ')'}</h2>
      <Link className="repo-link" to="/repositories">View repositories →</Link></div>
    {notice}
    {data?.repositories.length === 0 && <p className="subtle">Import a public GitHub repository to browse its source here.</p>}
    {data?.repositories.slice(0,3).map(repo => <div className="repo-entry" key={repo._id}>
      <div><Link className="repo-link" to={'/repositories/' + repo._id}>{repo.fullName}</Link></div>
      <div><Status repo={repo}/></div>
    </div>)}
  </section>;
}

export function RepositoriesPage() {
  const state = useRepositories();
  const navigate = useNavigate();
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const limits = state.data?.limits;
  const repos = state.data?.repositories.filter(r => r.fullName.includes(search.toLowerCase()));
  function submit(e) {
    e.preventDefault();
    if (!/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]+\/?$/i.test(url.trim())) {
      setMessage('Use the repository URL, for example https://github.com/owner/repository');
      return;
    }
    state.act('', 'POST', { url: url.trim() }, ({id}) => navigate('/repositories/' + id));
  }
  return <main className="repos">
    <h1>Repositories</h1>
    <form onSubmit={submit}>
      <label htmlFor="repo-url">Public GitHub repository URL</label>
      <div className="actions">
        <input type="text" inputMode="url" id="repo-url" value={url} placeholder="https://github.com/owner/repository"
          onChange={e => { setUrl(e.target.value); setMessage(''); }}/>
        <button className="action primary" disabled={state.busy}>{state.busy ? 'Working…' : 'Import Repository'}</button>
      </div>
      {message && <p className="problem" role="alert">{message}</p>}
      <p>Public repositories only. {limits && 'Up to ' + limits.count + ' repositories, ' + limits.files + ' files and ' + (limits.bytes / 1048576) + ' MiB per snapshot.'} You can leave while indexing continues.</p>
    </form>
    <Upload/>
    {state.notice}
    <div className="bar"><h2>Your repositories</h2>
      <input type="search" aria-label="Search repositories" placeholder="Filter by owner or name" style={{maxWidth:245}} value={search} onChange={e => setSearch(e.target.value)}/></div>
    {repos?.length === 0 && <div className="empty">{search ? 'No matching repositories.' : 'No repositories yet. Paste a GitHub URL above to get started.'}</div>}
    {repos?.map(repo => <article className="repo-entry" key={repo._id}>
      <div><Link className="repo-link" to={'/repositories/' + repo._id}>{repo.owner}/<strong>{repo.name}</strong></Link>
        <p>{repo.defaultBranch || 'Branch pending'} · {repo.lastImportedAt ? new Date(repo.lastImportedAt).toLocaleDateString() : 'No snapshot yet'}</p></div>
      <div><Status repo={repo}/></div>
      <Actions repo={repo} state={state}/>
    </article>)}
  </main>;
}

function makeTree(files, query) {
  const root = new Map();
  for (const file of files) {
    if (!file.path.toLowerCase().includes(query.toLowerCase())) continue;
    const parts = file.path.split('/');
    const name = parts.pop();
    let folder = root;
    for (const part of parts) {
      if (!folder.has(part)) folder.set(part, new Map());
      folder = folder.get(part);
    }
    folder.set(name, file);
  }
  return root;
}

function Branch({ tree, expanded, selected, select }) {
  return [...tree].map(([name, item]) => item instanceof Map ?
    <details key={name} open={expanded || undefined}><summary>{name}/</summary>
      <Branch tree={item} expanded={expanded} selected={selected} select={select}/>
    </details> :
    <button key={item._id} disabled={!!item.skipReason} aria-pressed={selected === item._id}
      onClick={() => select(item._id)}>{name}{item.skipReason && <small>Skipped · {item.skipReason}</small>}</button>);
}

function Viewer({ file, line, end }) {
  const lines=file.content.split(/\r\n?|\n/);
  useEffect(()=>{
    const el=document.querySelector('.viewer .source');
    if(el) el.scrollTop=(Number(line)-1)*parseFloat(getComputedStyle(el).lineHeight);
  },[line,file.path]);
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(file.content); setFeedback('Copied'); }
    catch { setFeedback('Clipboard unavailable. Select the text to copy.'); }
  }
  return <>
    <div className="bar"><code>{file.path}</code><div className="actions">
      <span role="status">{feedback}</span><button className="action" onClick={copy}>Copy code</button>
    </div></div>
    <div className="source" tabIndex={0} aria-label="Source code">
      <pre aria-hidden="true">{lines.map((_,i)=>i+1).join('\n')}</pre>
      <pre><code>{lines.map((text,i,all)=><span key={i} className={line && i+1>=Number(line) && i+1<=Number(end||line)?'source-hit':''}>{text}{i<all.length-1?'\n':''}</span>)}</code></pre>
    </div>
  </>;
}

function FileEvidence({file,info,graph}) {
  const item=info.structure.find(f=>f.path===file.path);
  const links=graph.edges.filter(e=>e.from===file.path || e.to===file.path);
  const symbols=graph.symbols.filter(s=>s.path===file.path);
  return <section className="file-evidence">
    <h2>Static file analysis</h2>
    <p>{item?.language||'Unknown language'} · {file.size ?? 'Unknown'} bytes · {item?.group}</p>
    {graph.skipped.includes(file.path) && <p>Source parsing unavailable for this file.</p>}
    <details open={links.length>0 && links.length<=6}><summary>Module references · {links.length}</summary>
      {links.map((e,i)=><div key={i}>{e.type} · {e.kind} · <SourceLink path={e.from} start={e.start}/>
        → {e.to?<SourceLink path={e.to}/>:e.specifier||'Unresolved expression'}</div>)}
    </details>
    <details><summary>Detected symbols · {symbols.length}</summary>
      {symbols.map((s,i)=><div key={i}><SourceLink {...s} symbol={s.name}/></div>)}
    </details>
  </section>;
}

function Explorer({ repo, info, graph, params, navigate }) {
  const { token } = useAuth();
  const [files, setFiles] = useState(null);
  const stale=params.has('revision')&&params.get('revision')!==repo.snapshot;
  const selected=stale?undefined:files?.find(f=>f.path===params.get('path') && (!f.skipReason||params.get('revision')===repo.snapshot))?._id;
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const tree = useMemo(() => makeTree(files || [], query), [files, query]);
  useEffect(() => {
    const controller = new AbortController();
    const path = '/' + repo._id + (selected ? '/files/' + selected + '?revision='+encodeURIComponent(repo.snapshot) : '/tree');
    repositoryRequest(token, path, 'GET', undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (selected) setFile(result.file);
      else setFiles(result.files);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [token, repo._id,repo.snapshot, selected]);
  return <><div className="explorer">
    <section className="tree" aria-label="Files">
      <input aria-label="Filter files" placeholder="Filter files…" type="search" value={query} onChange={e => setQuery(e.target.value)}/>
      {!files ? 'Loading tree…' : !tree.size ? (query ? 'No matching files' : 'No files in snapshot') :
        <Branch tree={tree} expanded={!!query} selected={selected} select={id => { setError(''); navigate({tab:'Files',path:files.find(f=>f._id===id).path}); }}/>}
    </section>
    <section className="viewer" aria-label="File viewer">
      {stale ? <div role="alert" className="empty problem">This citation belongs to a previous snapshot. Open the latest explanation.</div> :
        error ? <div role="alert" className="empty problem">{error}</div> :
        file && file._id === selected ? <Viewer end={params.get('end')} line={params.get('line')} key={selected} file={file}/> :
        <div className="empty">{selected ? 'Loading file…' : 'Select an indexed file to read its source.'}</div>}
    </section>
  </div>
    {file && selected===file._id && file.indexStatus==='skipped' && <p>Additional source from this commit. Static analysis excludes this file.</p>}
    {file && selected===file._id && file.indexStatus==='indexed' && graph && <><div className="actions"><button className="action" onClick={()=>navigate({tab:'Ask CodeAtlas',context:'file:'+file.path})}>Ask about this file</button>
      <button className="action" onClick={()=>navigate({tab:'Architecture',view:'Dependencies',node:file.path})}>View dependencies</button></div>
    <FileEvidence key={'static-'+selected} file={file} info={info} graph={graph}/></>}
    {file && selected===file._id && info?.structure.some(f=>f.path===file.path && f.available) && <Explanation key={selected} repo={repo} kind="file" target={file.path}/>}
  </>;
}

export function RepositoryPage() {
  const { id } = useParams();
  const state = useRepositories('/' + id);
  const repo = state.data?.repository;
  return <main className="repos">
    <Link className="repo-link" to="/repositories">← Repositories</Link>
    {state.notice}
    {repo && repo._id === id && <>
      <div className="bar">
        <div><h1>{repo.fullName}</h1>{repo.description && <p>{repo.description}</p>}
          {repo.defaultBranch && <p>{repo.defaultBranch} · <code title={repo.activeCommitSha}>{repo.activeCommitSha?.slice(0,10) || 'Empty repository'}</code></p>}
        </div>
        <Actions repo={repo} state={state} detail/>
      </div>
      <Status repo={repo}/>
      {repo.job.active && <p>Indexing continues if you leave this page.</p>}
      {repo.upload && <p>Private ZIP · Local analysis and source search only</p>}
      {['failed','retry_pending'].includes(repo.job.status) && <><p>GitHub could not finish this import. Download the ZIP from GitHub and open it below.</p><Upload/></>}
      {repo.snapshot && <Intelligence Explorer={Explorer} key={repo.snapshot} repo={repo}/>}
    </>}
  </main>;
}
