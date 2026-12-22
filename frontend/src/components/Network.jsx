import {useState,useEffect} from 'react';
import {useSearchParams} from 'react-router-dom';
import {useAuth} from '../context/auth';
import {repositoryRequest} from '../services/api';
import {SourceLink} from './Intelligence';
import './network.css';

function Impact({repo,path}) {
  const {token}=useAuth();
  const [data,set]=useState();
  useEffect(()=>{
    const controller=new AbortController();
    repositoryRequest(token,'/'+repo._id+'/dependencies?'+new URLSearchParams({path,snapshot:repo.snapshot}),'GET',undefined,controller.signal)
      .then(r=>set(r.dependencies)).catch(e=>{if(!controller.signal.aborted)set({error:e.message})});
    return ()=>controller.abort();
  },[token,path,repo]);
  if(!data || data.error) return <p>{data?.error||'Tracing imports…'}</p>;
  return <section><h3>Potential impact · static imports</h3>
    <p>Direct files import this file. Indirect files depend on it through other imports. A change may leave them unaffected.</p>
    {data.affected.map(f=><div key={f.path}>{f.depth===1?'Direct':'Indirect · '+f.depth+' hops'} <SourceLink path={f.path}/></div>)}
    {!data.affected.length && <p>No indexed dependents found.</p>}
    <p>Related groups · {data.groups.join(', ')||'None detected'}<br/>Possible workflows · {data.flows.join(', ')||'None detected'}</p>
    {data.truncated && <p>Limited to five hops and 50 files.</p>}
  </section>;
}

export default function Network({graph,repo,impactOpen}) {
  const [params,go]=useSearchParams();
  const [query,search]=useState('');
  const [filter,choose]=useState('All');
  const [scale,zoom]=useState(1);
  const [limit,show]=useState(8);
  const [impact,toggle]=useState(impactOpen);
  const path=graph.nodes.includes(params.get('node'))?params.get('node'):graph.edges.find(e=>e.to)?.from||graph.nodes[0];
  if(!path) return null;
  const group=graph.components.find(c=>c.files.includes(path));
  const matches=graph.nodes.filter(p=>p.toLowerCase().includes(query.toLowerCase()));
  const rows=graph.edges.flatMap(e=>[
    ...(e.to===path?[{...e,direction:'Incoming',other:e.from}]:[]),
    ...(e.from===path?[{...e,direction:'Outgoing',other:e.to}]:[])
  ]);
  const selected=rows.filter(e=>['All',e.direction,e.kind].includes(filter));
  function focus(node) {
    go({tab:'Architecture',view:'Dependencies',node});
    show(8);choose('All');search('');toggle(false);
  }
  return <section className="network">
    <div className="actions">
      <input type="search" placeholder="Find a file" aria-label="Find a file" value={query} onChange={e=>search(e.target.value)}/>
      <select aria-label="Focus file" value={matches.includes(path)?path:''} onChange={e=>focus(e.target.value)}>
        <option value="" disabled>{matches.length} matches</option>
        {matches.map(p=><option key={p}>{p}</option>)}
      </select>
    </div>
    <h3>{group?.name||'File'} · <SourceLink path={path}/></h3>
    <div className="actions">
      <button className="repo-link" onClick={()=>go({tab:'Ask CodeAtlas',context:'file:'+path})}>Ask about this file</button>
      {group && <button className="repo-link" onClick={()=>go({tab:'Ask CodeAtlas',context:'component:'+group.name})}>Ask about this component</button>}
    </div>
    {group && <p>Inferred role · {group.responsibility}</p>}
    {graph.workflows.filter(w=>w.steps.some(s=>s.path===path||s.related===path)).map(w=>
      <button className="repo-link" key={w.id} onClick={()=>go({tab:'Workflows',flow:w.id})}>{w.name}</button>)}
    <div className="actions">
      <select aria-label="Filter references" value={filter} onChange={e=>choose(e.target.value)}>
        {['All','Incoming','Outgoing','internal','external','unresolved'].map(k=><option key={k}>{k}</option>)}
      </select>
      <button className="action" aria-label="Zoom out" onClick={()=>zoom(Math.max(.7,scale-.15))}>−</button>
      <button className="action" aria-label="Zoom in" onClick={()=>zoom(Math.min(2,scale+.15))}>+</button>
      <button className="action" onClick={()=>zoom(1)}>Fit</button>
      <button className="action" onClick={()=>{focus(path);zoom(1)}}>Reset</button>
      <button className="action" aria-expanded={impact} onClick={()=>toggle(!impact)}>View Impact</button>
    </div>
    <p>{selected.length} references · Arrows follow imports. <span className="external">Amber · package candidate</span> / <span className="unresolved">Pink · unresolved</span></p>
    <div className="pan" tabIndex={0} role="group" aria-label="Connected files">
      <div style={{width:scale*100+'%',fontSize:scale+'em'}}>
        {selected.slice(0,limit).map((e,i)=><div className="neighbors" key={i}>
          <strong>{path}</strong>
          <button className="repo-link" aria-label={e.direction+' reference at line '+e.start}
            onClick={()=>go({tab:'Files',path:e.from,line:String(e.start)})}>
            <svg viewBox="0 0 56 12" width="56" aria-hidden="true" style={{transform:e.direction==='Incoming'?'rotate(180deg)':''}}>
              <path d="M1 6H54 M47 1L54 6L47 11" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            </svg>L{e.start}
          </button>
          {e.other?<button className="repo-link" onClick={()=>focus(e.other)}>{e.other}</button>:<span className={e.kind}>{e.specifier||'Unknown'}</span>}
        </div>)}
      </div>
    </div>
    {selected.length>limit && <button className="action" onClick={()=>show(limit+8)}>Show more</button>}
    {impact && <Impact key={path} repo={repo} path={path}/>}
  </section>;
}
