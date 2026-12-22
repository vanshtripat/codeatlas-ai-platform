import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {repositoryRequest} from '../services/api';
import {useAuth} from '../context/auth';
import {SourceLink} from './Intelligence';
import './chat.css';

function Copy({text,label}) {
  const [state,set]=useState('');
  return <button className="repo-link" onClick={async()=>{
    try {await navigator.clipboard.writeText(text);set('Copied')}
    catch {set('Select text to copy')}
  }}>{state||label}</button>;
}

function Turn({guide,local,turn,stale,retry,disabled,snapshot}) {
  const {answer,question,context,status,matches,citations}=turn;
  return <article>
    <small>You {context && ' · '+context}</small>
    <h3>{question}</h3>
    {turn.partial && !stale && <p>{turn.missing?.length?'Could not retrieve '+turn.missing.join(', '):'Additional source unavailable. Showing indexed evidence only.'}</p>}
    {answer?<><small>{turn.provider} · {turn.model} {turn.inferred && ' · Includes inference'}</small>
      <div className="answer">{answer}</div>
      {!stale && citations.map(c=><SourceLink snapshot={snapshot} key={c.evidence} {...c}/>)}
      <Copy label="Copy answer" text={answer}/></>:
      <p role="status">{stale?'Previous snapshot':status==='unavailable'?'The requested source is unavailable for this snapshot. Try again later or use an indexed path.':status==='empty'?'I could not find enough evidence in the available files. Try an exact symbol or repository path.':
        local?'Local source search · Private ZIP': ['failed','retry_pending'].includes(status)?'AI answers are temporarily unavailable. Relevant repository sources are shown below.'+
          (status==='retry_pending'?' Retry scheduled.':''):'Finding an answer · '+status}</p>}
    {!stale && guide && !answer && ['failed','empty'].includes(status) && /what does|start reading|begin|explain this repository|architecture|which files/i.test(question)&&
      <section><h3>From the local guide</h3><p>{guide.facts.join(' ')}</p>
        {guide.reading.slice(0,3).map(r=><div key={r.path}><SourceLink {...r}/> {r.reason}</div>)}
      </section>}
    {!local && !stale && status==='failed' && <button disabled={disabled} className="action" onClick={retry}>Retry question</button>}
    {!stale && matches.length>0 && <details open={!answer}>
      <summary>Source matches · {matches.length}</summary>
      {matches.map(m=><section key={m.evidence}>
        <SourceLink snapshot={snapshot} {...m}/>
        {m.preview && <><Copy label="Copy snippet" text={m.preview}/><pre>{m.preview}</pre></>}
      </section>)}
    </details>}
  </article>;
}

export default function Chat({repo,graph,guide}) {
  const {token}=useAuth();
  const [params,go]=useSearchParams();
  const id=params.get('chat')||'';
  const context=params.get('context')||'';
  const base='/'+repo._id+'/conversations';
  const [list,setList]=useState([]);
  const [data,setData]=useState();
  const [error,report]=useState('');
  const [busy,setBusy]=useState(false);
  const [question,write]=useState(params.get('prompt')?.slice(0,800)||'');
  const [version,refresh]=useState(0);
  const pending=useRef();
  useEffect(()=>{
    const media=window.matchMedia('(max-width:700px)');
    function resize(){if(drawer.current) drawer.current.open=!media.matches}
    media.addEventListener('change',resize);
    return ()=>media.removeEventListener('change',resize);
  },[]);
  const drawer=useRef();
  const last=useRef();
  const current=data?.id===id?data:null;
  const disabled=busy||!!(id&&!current)||current?.active||current?.stale;
  function open(chat,focus='') {
    go({tab:'Ask CodeAtlas',chat,context:focus});
    if(drawer.current && window.innerWidth<=700) drawer.current.open=false;
    report('');
  }
  useEffect(()=>{
    const c=new AbortController();
    let timer;
    const deadline=Date.now()+10*60*1000;
    const get=url=>repositoryRequest(token,url,'GET',undefined,c.signal);
    async function load(first) {
      if(Date.now()>deadline)return report('Automatic updates paused. Reload to check progress.');try {
        if(first) setList((await get(base)).conversations);
        if(!id) return;
        const next=await get(base+'/'+id);
        if(c.signal.aborted) return;
        setData({...next,id});
        if(next.active) timer=setTimeout(()=>load(false),2300);
      } catch(e){if(!c.signal.aborted) report(e.message)}
    }
    load(true);
    return ()=>{c.abort();clearTimeout(timer)};
  },[id,base,token,version]);
  useEffect(()=>{
    if(current?.turns.length) last.current?.scrollIntoView({block:'nearest'});
  },[id,current?.turns.length,current?.active]);
  async function act(action,body) {
    if(busy) return;
    setBusy(true);report('');
    try {
      let chat=id;
      if(action==='new'||action==='delete') pending.current=null;
      if(action==='delete') {
        if(!window.confirm('Delete this conversation and its messages?')) return;
        await repositoryRequest(token,base+'/'+id,'DELETE');
        open('');
      } else {
        if(!chat||action==='new') chat=(await repositoryRequest(token,base,'POST',{snapshot:repo.snapshot})).id;
        open(chat,context);
        if(body) {
          await repositoryRequest(token,base+'/'+chat+'/messages','POST',body);
          pending.current=null;write('');
        }
      }
    } catch(e){report(e.message)}
    finally {refresh(n=>n+1);setBusy(false)}
  }
  function send(text) {
    if(disabled||!text.trim()) return;
    const prev=pending.current;
    if(prev?.question!==text||prev?.context!==context)
      pending.current={question:text,context,requestId:crypto.randomUUID()};
    act('send',pending.current);
  }
  const label=graph?.workflows.find(w=>'workflow:'+w.id===context)?.name||context;
  return <div className="chat">
    <aside>
      <button className="action" disabled={busy} onClick={()=>act('new')}>New conversation</button>
      <details ref={drawer} open={window.innerWidth>700}><summary>History ({list.length})</summary>
        {list.map(c=><button key={c._id} disabled={busy} aria-pressed={id===c._id} onClick={()=>open(c._id)}>
          {c.title}<small>{c.snapshot!==repo.snapshot?'Previous snapshot · ':''}{c.commit.slice(0,8)}</small>
        </button>)}
      </details>
      {id && <button className="repo-link" disabled={busy} onClick={()=>act('delete')}>Delete conversation</button>}
    </aside>
    <section>
      <p>{repo.indexedFileCount} of {repo.fileCount} known files indexed. {repo.coverage==='partial'?'Some evidence may be missing. Name an exact path to check a file skipped for budget limits. ':''}Import tracing supports JavaScript and TypeScript.</p>
      {busy && <p role="status">Looking for relevant source files…</p>}
      {error && <p role="alert">{error}</p>}
      {current?.stale && <p>Previous snapshot · Start a new conversation for current source links.</p>}
      {!id||current?.turns.length===0?<><h2>Ask about {repo.fullName}</h2>
        <div className="actions">{['Explain this repository','Where does execution begin?','Which files should I read first?'].map(q=>
          <button disabled={disabled} className="action" key={q} onClick={()=>send(q)}>{q}</button>)}</div></>:
        !current?'Loading conversation…':current.turns.map(t=><Turn guide={guide} local={repo.upload} snapshot={repo.snapshot} key={t.requestId} turn={t} stale={current.stale}
          disabled={disabled} retry={()=>act('send',{requestId:t.requestId,retry:true})}/>)}
      <div ref={last}/>
      {context && <button className="repo-link" onClick={()=>open(id)}>Context · {label} ×</button>}
      <textarea rows={3} maxLength={800} aria-label="Repository question" placeholder="Ask about the indexed code…" value={question}
        onChange={e=>write(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(question)}}}/>
      <div className="bar"><small>{repo.upload?'Private ZIP · Search indexed source locally.':'Gemini may receive your question, recent questions and selected excerpts. Leave out secrets.'}</small>
        <button className="action" disabled={disabled||!question.trim()} onClick={()=>send(question)}>{busy?'Sending…':'Send'}</button></div>
    </section>
  </div>;
}
