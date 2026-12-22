import Health from './Health';
import Chat from './Chat';
import {Architecture,Workflows} from './Diagrams';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { repositoryRequest } from '../services/api';
import './intelligence.css';

import {Chapter} from './Wiki';

function pages(info,graph){
  if(!info)return []
  const g=info.guide
  return [
    (g.setup.length||g.scripts.length||g.env.length)&&'Getting Started',
    'Architecture',graph.components.length&&'Core Components',
    g.paths.length&&'Data Flow','Workflows',
    graph.workflows.some(f=>!f.test&&/^[A-Z]+ \//.test(f.name))&&'API Documentation',
    g.schemas.length&&'Database Structure',g.technologies.length&&'Dependencies',
    g.reading.length&&'Reading Guide'
  ].filter(Boolean)
}

function useResource(path) {
  const {token}=useAuth();
  const [data,setData]=useState();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let timer;
    const deadline=Date.now()+90000;
    let polling=false;
    async function load(){
      if(Date.now()>deadline) return setError('This is taking longer than expected. Check the saved result again.');
      try {
        const next=await repositoryRequest(token,path,'GET',undefined,controller.signal);
        if(controller.signal.aborted) return;
        setError('');
        setData(next);
        polling=['queued','processing','retry_pending'].includes(next.analysis?.status);
        if(polling)
          timer=setTimeout(load,2200);
      } catch(e){
        if(!controller.signal.aborted) {
          setError(e.message);
          if(polling || (revision && path.includes('/explanation?'))) timer=setTimeout(load,10000);
        }
      }
    }
    load();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[path,token,revision]);
  async function generate(){
    setBusy(true);
    setError('');
    try{
      setData(await repositoryRequest(token,path,'POST'));
      refresh(v=>v+1);
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  const notice=error?<p className="problem" role="alert">{error} <button className="repo-link" onClick={()=>{setError('');refresh(v=>v+1);}}>Retry loading</button></p>:!data&&<p role="status">Loading…</p>;
  return {data,notice,busy,generate};
}

export function SourceLink({path,start,end,symbol,snapshot,linkText}) {
  const [params,navigate]=useSearchParams();
  return <button className="repo-link citation" onClick={()=>navigate({tab:'Files',path,...(snapshot?{revision:snapshot,chat:params.get('chat')||''}:{}),line:String(start||1),end:String(end||start||1)})}>
    {linkText||<>{symbol && symbol+' · '}{path}{start && ' L'+start+(end>start?'–'+end:'')}</>}
  </button>;
}

export function Explanation(props){
  return props.repo.upload?null:<RemoteExplanation {...props}/>
}
function RemoteExplanation({repo,kind='repository',target=''}) {
  const query=new URLSearchParams({snapshot:repo.snapshot,kind,target});
  const {data,notice,busy,generate}=useResource('/'+repo._id+'/explanation?'+query);
  const job=data?.analysis;
  const local=job?.provider==='local';
  const partial=job?.result?.some(s=>s.omitted||s.text==='Unknown');
  const active=['queued','processing','retry_pending'].includes(job?.status);
  const phase={preparing:'Preparing repository context',generating:'Generating explanation',
    backup:'Trying another AI service',fallback:'Trying fallback model',verifying:'Verifying source references'};
  const status={queued:phase.preparing,processing:phase[job?.phase]||phase.generating,
    retry_pending:'Retry scheduled',completed:'Explanation completed',failed:'Explanation failed'};
  const label={repository:'Explain with AI',architecture:'Explain Architecture with AI',workflow:'Explain Workflow with AI',file:'Explain File'}[kind];
  return <section className={'explain'+(!job?.result?' compact':'')}>
    {notice}
    {job && <>
      <div className="bar"><div>{job.result && <h2>{local?'Additional source notes':partial?'Partial AI explanation':'AI-enhanced explanation'}</h2>}
        <p>Optional · Share selected excerpts with Gemini and any enabled backup.</p></div>
        <button className="action primary" disabled={busy||active} onClick={generate}>
          {busy?'Submitting…':active?'Working…':local||job.status==='failed'?'Retry AI Analysis':job.result?'Regenerate':label}
        </button></div>

      {job.status!=='idle' && <p role="status">{status[job.status]} {job.retryAt && ' · '+new Date(job.retryAt).toLocaleTimeString()} {job.message}</p>}
      {local && <p>AI is unavailable. These notes come from indexed source.</p>}
      {partial && <p>Some sections lacked enough verified evidence and were omitted.</p>}
      {job.result && <>
        <p>{job.status!=='completed'?'Previous successful result · ':''}{local?'Generated from source structure':job.provider+' · '+job.modelUsed} · {new Date(job.generated).toLocaleString()}</p>
        {job.result.filter(s=>!s.omitted && s.text!=='Unknown').map(s=><div className="finding" key={s.heading}><strong>{s.heading}</strong>
          <div>{s.inferred && <em>Inferred · </em>}{s.text==='Unknown'?'The available source does not establish this.':s.text}
            <div>{s.references.map((r,i)=><SourceLink key={i} {...r} snapshot={repo.snapshot}/>)}</div>
          </div></div>)}
      </>}
    </>}
  </section>;
}

function Folders({files,prefix=''}) {
  const folders=new Map();
  const meanings={src:'Main source code',components:'Reusable interface elements',routes:'Request endpoints',controllers:'Request handling',
    models:'Data structures',services:'Shared business logic',tests:'Automated checks',test:'Automated checks',lib:'Library implementation',
    middleware:'Checks before a request is handled',utils:'Shared helpers',docs:'Project documentation',pages:'Screen layouts',
    '.github':'Repository automation',workflows:'Automation steps',public:'Public assets',config:'Application settings'};
  for(const file of files){
    const tail=file.path.slice(prefix.length);
    if(!tail.includes('/'))continue;
    const name=tail.split('/')[0];
    if(!folders.has(name))folders.set(name,[]);
    folders.get(name).push(file);
  }
  return <div className="folders">{[...folders].map(([name,items])=>
    <details key={name}><summary><code>{name}/</code> · {Object.hasOwn(meanings,name)?meanings[name]:[...new Set(items.map(f=>f.group))].join(', ')} ({items.length})</summary>
      <Folders files={items} prefix={prefix+name+'/'}/></details>)}
    {prefix && files.filter(f=>!f.path.slice(prefix.length).includes('/')).map(f=><div key={f.path}><SourceLink path={f.path}/></div>)}
  </div>;
}

function Command({command,path}){
  const [feedback,set]=useState('');
  return <div className="actions"><code>{command}</code>
    <button className="repo-link" onClick={async()=>{try{await navigator.clipboard.writeText(command);set('Copied')}catch{set('Select to copy')}}}>{feedback||'Copy'}</button>
    <SourceLink path={path}/></div>;
}

function Overview({repo,info}) {
  const g=info.guide;
  return <article className="guide">
    <section>
      <h2>What is this project?</h2>
      <p className="intro">{g.facts.join(' ')}</p>
      <div className="byline">Based on {repo.coverage==='partial'?'available indexed files':'repository files'} · {g.doc?<SourceLink path={g.doc}/>:'Repository metadata and source'}</div>
      {info.structure.some(f=>f.available) && <Explanation repo={repo}/>}
    </section>
    {g.features.length>0 && <section><h2>Main features</h2><ul>{g.features.map(f=><li key={f}>{f}</li>)}</ul></section>}
    <section><h2>How it works</h2>
      {g.operations.length?<ol>{g.operations.map((op,i)=><li key={i}>{op.text} <SourceLink {...op}/></li>)}</ol>:<p>No execution path was verified. Start with the files below.</p>}
    </section>
    <section><h2>Technologies used</h2>
      <table><thead><tr><th>Technology</th><th>Purpose</th><th>Evidence</th></tr></thead>
        <tbody>{g.technologies.map(t=><tr key={t.name}><th scope="row">{t.name}</th><td>{t.purpose}</td>
          <td>{t.method} <SourceLink path={t.path}/>{t.declared && <div>Declared in <SourceLink path={t.declared}/></div>}</td></tr>)}</tbody></table>
      {!g.technologies.length && <p>No recognized technologies in the indexed files.</p>}
    </section>
    {info.directories.length>0 && <section><h2>Important folders</h2><p>Responsibilities inferred from names and contents. Expand a folder to read its files.</p>
      <Folders files={info.structure}/></section>}
    <section><h2>Important files</h2>
      {g.reading.map(({path,reason})=><div key={path} className="file-row">
        <div><strong>{path.split('/').at(-1)}</strong><br/><code>{path}</code></div>
        <span>{reason}</span><SourceLink path={path} linkText="Open source"/></div>)}
      {!g.reading.length && <p>No readable source was indexed for this snapshot.</p>}
    </section>
    {!!g.reading.length && <section><h2>Where to start reading</h2>
      <ol>{g.reading.slice(0,5).map(({path,reason})=><li key={path}><SourceLink path={path}/>{reason}</li>)}</ol></section>}
    <section><h2>How to run the project</h2>
      {!!g.tools.length && <p>Detected tools · {g.tools.join(', ')}</p>}
      {!!g.env.length && <p>Configuration names found in source · <code>{g.env.join(', ')}</code></p>}
      {g.setup.length?<><p>Review each command and the referenced file before using it. CodeAtlas only copies text.</p>
        {g.setup.map(s=><Command key={s.path+s.command} {...s}/>)}</>:<p>No supported setup command found in the indexed documentation or manifests.</p>}
      {!!g.scripts.length && <p>Available package scripts · {g.scripts.join(', ')}</p>}
      <details><summary>Snapshot details</summary>
        <p>Indexed commit <code>{info.commit}</code> · {new Date(info.indexedAt).toLocaleString()}</p>
        {!!repo.topics?.length && <p>Topics · {repo.topics.join(', ')}</p>}
        {repo.homepage && <p>Homepage · {repo.homepage}</p>}
      </details>
    </section>
  </article>;
}

export default function Intelligence({repo,Explorer}) {
  const [params,navigate]=useSearchParams();
  const [drawer,showChat]=useState(false);
  const [collapsed,collapse]=useState(false);
  const [filter,search]=useState('');
  const [selected,setSelected]=useState([]);
  function toggle(path){setSelected(old=>old.includes(path)?old.filter(p=>p!==path):old.length<5?[...old,path]:old)}
  const sub=params.get('view')||'System overview';
  const requested=params.get('tab');
  const resource=useResource('/'+repo._id+'/intelligence');
  const data=resource.data?.snapshot===repo.snapshot?resource.data:null;
  const info=data?.info;
  const chapters=pages(info,data?.graph);
  const tabs=['Overview',...chapters,'Files','Ask CodeAtlas'];
  const tab=requested==='Architecture'&&sub==='Workflows'?'Workflows':[...tabs,'Code Health'].includes(requested)?requested:tabs[0];
  const index=tabs.indexOf(tab);
  const change=name=>navigate({...Object.fromEntries(params),tab:name,view:'',context:'',prompt:'',revision:''});
  return <>
    {info && <div className="byline">{Object.entries(info.languages).map(([name,n])=>name+' '+n).join(' · ')}{data.graph.limited && ' · Some references or traces omitted'}</div>}
    <div className="actions">
      <button className="action wiki-menu" aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>{collapsed?'Show pages':'Hide pages'}</button>
      {tab!=='Ask CodeAtlas'&&<button className="action" onClick={()=>showChat(true)}>Open chat panel</button>}
    </div>
    {drawer&&<aside className="chat-drawer" aria-label="Repository chat" onKeyDown={e=>{if(e.key==='Escape')showChat(false)}} onClick={e=>{if(e.target.closest('.citation'))showChat(false)}}>
      <button className="action" onClick={()=>showChat(false)}>Close chat</button>
      <Chat repo={repo} graph={data?.graph} guide={info?.guide}/>
    </aside>}
    <div className="wiki">
    <nav className={'repo-tabs'+(collapsed?' closed':'')} aria-label="Repository">
      <input type="search" aria-label="Search documentation" placeholder="Find a page" value={filter} onChange={e=>search(e.target.value)}/>
      {tabs.filter(name=>name.toLowerCase().includes(filter.toLowerCase())).map(name=><button key={name} aria-pressed={tab===name} onClick={()=>change(name)}>{name}</button>)}
      <button className="health-link" aria-pressed={tab==='Code Health'} onClick={()=>change('Code Health')}>Code Health{selected.length?' ('+selected.length+')':''}</button>
    </nav>
    <div className="chapter">
    {chapters.includes(tab)&&!['Architecture','Workflows'].includes(tab)&&<Chapter tab={tab} info={info} graph={data.graph}/>}
    {resource.notice}
    {resource.data && !data && <p role="alert">Snapshot changed. Reload to see current results.</p>}
    {tab==='Architecture' && <nav className="actions modes">{['System overview','Dependencies'].map(view=>
      <button className="action" key={view} aria-pressed={sub===view||(sub==='Change impact'&&view==='Dependencies')} onClick={()=>navigate({...Object.fromEntries(params),tab:'Architecture',view})}>{view==='Dependencies'?'Technical Dependencies':'Simple Architecture'}</button>)}</nav>}
    {tab==='Architecture' && data && <Architecture key={sub} view={sub} repo={repo} graph={data.graph} simple={info.guide.simple} cycles={data.health.cycles}/>}
    {tab==='Code Health' && data && <Health repo={repo} data={data} selected={selected} toggle={toggle}/>}
    {!repo.upload && tab==='Files' && params.get('path') && <div className="actions selection">
      <button className="action" disabled={selected.length>=5&&!selected.includes(params.get('path'))} onClick={()=>toggle(params.get('path'))}>{selected.includes(params.get('path'))?'Remove from review':'Select for review'}</button>
      <button className="repo-link" onClick={()=>navigate({tab:'Code Health'})}>Review selection ({selected.length}/5)</button></div>}
    {tab==='Workflows' && data && <Workflows graph={data.graph} repo={repo} guide={info.guide}/>}
    {tab==='Overview' && info && <Overview repo={repo} info={info}/>}
    {tab==='Ask CodeAtlas' && <Chat repo={repo} graph={data?.graph} guide={info?.guide}/>}
    {tab==='Files' && (params.get('revision') && params.get('revision')!==repo.snapshot?<p>Previous snapshot. Open the current file from the file tree.</p>:<Explorer graph={data?.graph} repo={repo} info={info} params={params} navigate={navigate}/>) }
    <footer className="actions">
      {index>0&&<button className="repo-link" onClick={()=>change(tabs[index-1])}>Previous · {tabs[index-1]}</button>}
      {index>=0&&index<tabs.length-1&&<button className="repo-link" onClick={()=>change(tabs[index+1])}>Next · {tabs[index+1]}</button>}
    </footer></div></div>
  </>;
}
