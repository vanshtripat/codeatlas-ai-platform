import {useState,useEffect} from 'react';
import {useAuth} from '../context/auth';
import {repositoryRequest} from '../services/api';
import {SourceLink} from './Intelligence';
import Export from './Export';

function Findings({repo,data}){
  const {health:h,info,graph}=data;
  const scope=info.indexed+' of '+info.known+' files indexed · '+info.source+' recognized source files · '+repo.coverage;
  const languages=Object.entries(info.languages).map(([k,n])=>k+' ('+n+')').join(', ')||'Unknown languages';
  const limits='Static observations only. No test coverage or security guarantee. '+(graph.limited||graph.skipped.length?'Some imports could not be traced.':'Only recognized imports are traced.');
  const rows=[
    ['Documentation',h.docs,h.docs.length?'Start with the project notes to understand intended usage.':'A short README would help new contributors if none exists outside the index.'],
    ['Test files',h.tests,'Names suggest tests, not measured coverage. Check for tests of changed behavior.'],
    ['Configuration',h.config,'Inspect configuration before assuming how to build or run this project.'],
    ['Large files',h.large,'At least 32 KiB. Review whether independent responsibilities could be separated.'],
    ['Common dependencies',h.hubs.map(x=>x.path),'At least five direct importers. Check change impact before editing shared interfaces.'],
    ['Unresolved relative imports',h.unresolved.map(e=>e.from),'Confirm paths and skipped files before treating an import as broken.'],
    ...h.cycles.map((paths,i)=>['Circular group '+(i+1),paths,'These files can reach one another through imports. Check initialization order and consider extracting shared logic.'])
  ];
  const sizes='Below 4 KiB, 4–32 KiB, 32 KiB or more · '+h.sizes.join(' / ');
  const text=['# Health · '+repo.fullName,repo.activeCommitSha,h.generated,scope,languages,sizes,limits,
    ...rows.flatMap(([name,paths,why])=>['## '+name,paths.join(', ')||'Not detected in index',why])].join('\n\n');
  return <section className="observations">
    <div className="bar"><h2>Repository health</h2><Export text={text}/></div>
    <p>{scope}</p><p>{languages}</p><p>{sizes}</p>
    <p>{limits} {h.cycles.length} circular groups detected.</p>
    {rows.map(([name,paths,why])=><details key={name}>
      <summary>{name} · {paths.length||'Not detected in indexed files'}</summary>
      <p>{why}</p>
      {paths.map((path,i)=><SourceLink key={i} path={path} start={paths.length && name==='Unresolved relative imports'?h.unresolved[i].start:undefined}/>)}
    </details>)}
  </section>;
}

function Saved({repo,job,remove,retry,expanded}){
  const stale=job.snapshot!==repo.snapshot;
  const r=job.result;
  const scope=job.indexed+' / '+job.total+' indexed · '+job.coverage+' · '+job.paths.join(', ');
  const text=r&&['# '+repo.fullName+' · '+job.focus,job.commit,job.updatedAt,scope,job.provider+' · '+job.model,
    r.summary,r.limitations,...r.imports.map(e=>e.from+' L'+e.start+' imports '+e.to),
    ...r.findings.flatMap(f=>['## '+f.severity+' · '+f.category+' · '+f.title,f.explanation,f.impact,f.suggestion,
      ...f.references.map(c=>c.path+' L'+c.start+'–'+c.end)]),'## Learning points',...r.learningPoints].join('\n\n');
  return <details className="saved" open={expanded}>
    <summary>{job.focus} · {job.paths.length} files · {job.status.replace('_',' ')} · {job.commit.slice(0,8)} {stale?'· Previous snapshot':''}</summary>
    <p>{scope}</p>
    {r?<><p>{job.provider} · {job.model} · {new Date(job.updatedAt).toLocaleString()}</p>
      <h3>{r.summary}</h3><p>{r.limitations}</p>
      {r.imports.map((e,i)=><p key={i}>Static import · {e.from} L{e.start} → {e.to}</p>)}
      {r.findings.map((f,i)=><article key={i}>
        <h3>{f.severity} · {f.category} · {f.title}</h3>
        <p>{f.explanation} {f.impact}</p><p>Next step · {f.suggestion}</p>
        {f.suggestedCode && <pre>{f.suggestedCode}</pre>}
        {f.references.map((c,j)=>stale?<p key={j}>{c.path} L{c.start}–{c.end}</p>:<SourceLink key={j} snapshot={job.snapshot} {...c}/>)}
      </article>)}
      <h3>Learning points</h3>{r.learningPoints.map((t,i)=><p key={i}>{t}</p>)}
      <Export text={text}/></>:job.status==='failed'?<p>Review unavailable. {!stale&&<button className="repo-link" onClick={retry}>Retry review</button>}</p>:
      <p role="status">{job.phase==='backup'?'Trying another AI service.':'Review in progress. You can return later.'}</p>}
    <button className="repo-link" onClick={remove}>Delete report</button>
  </details>;
}
export default function Health({repo,data,selected,toggle}){
  const {token}=useAuth();
  const [focus,choose]=useState('General');
  const [jobs,set]=useState([]);
  const [busy,wait]=useState(false);
  const [error,show]=useState('');
  const [version,refresh]=useState(0);
  const path='/'+repo._id+'/reports';
  useEffect(()=>{
    const c=new AbortController();
    let timer;
    const deadline=Date.now()+10*60*1000;
    async function load(){
      if(Date.now()>deadline)return show('Automatic updates paused. Reload to check progress.');try {
        const {reports}=await repositoryRequest(token,path,'GET',undefined,c.signal);
        if(c.signal.aborted)return;
        set(reports);
        if(reports.some(j=>!['completed','failed'].includes(j.status)))timer=setTimeout(load,2400);
      }catch(e){if(!c.signal.aborted)show(e.message)}
    }
    load();return ()=>{clearTimeout(timer);c.abort()};
  },[token,path,version]);
  async function act(job,remove=false){
    if(busy||remove&&!confirm('Delete this saved report?'))return;
    wait(true);show('');
    try {
      await repositoryRequest(token,path+(remove?'/'+job._id:''),remove?'DELETE':'POST',
        remove?undefined:{snapshot:repo.snapshot,paths:job?.paths||selected,focus:job?.focus||focus});
      refresh(v=>v+1);
    }catch(e){show(e.message)}finally{wait(false)}
  }
  return <div className="health">
    <Findings repo={repo} data={data}/>
    {!repo.upload&&<section>
      <h2>Review selected files · {selected.length}/5</h2>
      <p>Choose up to five complete source files. Analysis sends selected code and import links to AI. The serialized limit is 24,000 characters by default.</p>
      <details open><summary>Choose files</summary>
        <div className="choices">{data.info.structure.filter(f=>f.available&&/\.(?:[cm]?[jt]sx?|py|java|go|rs|rb|php|kt|cs|c|cpp|h|swift|vue|css|html)$/i.test(f.path)).map(f=>
          <label key={f.path}><input type="checkbox" checked={selected.includes(f.path)} disabled={selected.length===5&&!selected.includes(f.path)} onChange={()=>toggle(f.path)}/> {f.path}</label>)}</div>
      </details>
      <div className="actions">{selected.map(path=><button className="repo-link" key={path} onClick={()=>toggle(path)}>{path} ×</button>)}</div>
      <div className="actions"><label>Focus <select value={focus} onChange={e=>choose(e.target.value)}>
        {['General','Correctness','Code quality','Maintainability','Performance','Defensive security'].map(f=><option key={f}>{f}</option>)}
      </select></label>
      <button className="action primary" disabled={!selected.length||busy} onClick={()=>act()}>Review selected files</button></div>
      {error&&<p role="alert">{error}</p>}
      <h2>Saved reports</h2>
      {!jobs.length&&<p>Completed reviews will appear here.</p>}
      {jobs.map((job,i)=><Saved key={job._id} expanded={!i} repo={repo} job={job} retry={()=>act(job)} remove={()=>act(job,true)}/>)}
    </section>}
  </div>;
}
