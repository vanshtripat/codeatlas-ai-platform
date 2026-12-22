import './guide.css';
import Network from './Network';
import {useSearchParams} from 'react-router-dom';
import {useState,useId,useEffect,useRef} from 'react';
import {SourceLink,Explanation} from './Intelligence';

// All geometry is local. Source names are text children only.
function Relations({rows,title}) {
  const [page,setPage]=useState(0);
  if(!rows.length) return <p>No resolved connections in the indexed files.</p>;
  return <>
    <div className="relations" role="group" aria-label={title} tabIndex={0}>
      {rows.slice(page*10,page*10+10).map(({left,right,verb,evidence},i)=>
        <div key={i} className="relation">
          <div>{left}</div>
          <span>{verb}<svg viewBox="0 0 100 12" aria-hidden="true">
            <path d="M0 6H98 M90 1L98 6L90 11" fill="none" stroke="currentColor" strokeWidth="1.5"/>
          </svg></span>
          <div>{right}</div>
          <details><summary>Evidence</summary><SourceLink path={evidence.from} start={evidence.start}/></details>
        </div>)}
    </div>
    {rows.length>10 && <div className="actions">
      <button className="action" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
      {page+1} / {Math.ceil(rows.length/10)}
      <button className="action" disabled={(page+1)*10>=rows.length} onClick={()=>setPage(page+1)}>Next</button>
    </div>}
  </>;
}

// Lay out the most useful connected paths. Additional links stay in the inspector.
function layers(nodes,links){
  const pending=new Set(nodes.map(n=>n.name));
  const rows=[],arrows=[];
  while(pending.size){
    const root=[...pending].find(n=>!links.some(e=>pending.has(e.from)&&e.to===n))||[...pending][0];
    pending.delete(root);
    let row=[root];
    rows.push(row);
    while(row.length){
      const next=[];
      for(const from of row){
        const choices=links.filter(e=>e.from===from && pending.has(e.to))
          .sort((a,b)=>Number(a.to==='External packages')-Number(b.to==='External packages'));
        for(const edge of choices){
          if(next.length===2 || (row.length===2 && next.length))break;
          next.push(edge.to);pending.delete(edge.to);arrows.push(edge);
        }
      }
      if(next.length)rows.push(next);
      row=next;
    }
  }
  return {rows,arrows};
}

function chart(flow){
  const rows=[],arrows=[],positions=new Map();
  for(const step of flow.steps){
    const edge=flow.edges.find(e=>e.to===step.id);
    const depth=edge?positions.get(edge.from)+1:0;
    positions.set(step.id,depth);
    (rows[depth]??=[]).push(step.id);
    if(edge)arrows.push({...edge,verb:edge.branch});
  }
  return {rows,arrows};
}

function Drawing({layout,flow,selected,onSelect,nodes}){
  const [zoom,setZoom]=useState(1);
  const [width,setWidth]=useState(540);
  const ref=useRef(null);
  const marker=useId();
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.min(700,Math.floor(entry.contentRect.width))));
    observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  const {rows,arrows}=layout;
  const w=Math.max(300,width);
  const heights=rows.map(row=>row.some(id=>flow?.steps[id]?.label==='Condition')?80:60);
  const boxes=new Map();
  let y=12;
  rows.forEach((row,i)=>{
    row.forEach((id,j)=>{
      const edge=arrows.find(e=>e.to===id);
      const parent=edge&&boxes.get(edge.from);
      const x=row.length===2?w*(j?0.75:0.25):flow&&parent&&parent.split?parent.x:w/2;
      const split=x!==w/2;
      const decision=flow?.steps[id]?.label==='Condition';
      const bw=decision?Math.min(250,w-22):Math.min(260,(split?w/2:w)-16);
      boxes.set(id,{x,y,bw,h:heights[i],split,decision});
    });
    y+=heights[i]+(flow?39:45);
  });
  const h=y-(flow?27:33);
  function reset(){
    setZoom(1);
    ref.current.scrollTo(0,0);
  }
  return <div className="drawing">
    <div className="actions">
      <button className="action" aria-label="Zoom out" onClick={()=>setZoom(z=>Math.max(.7,z-.15))}>−</button>
      <span>{Math.round(zoom*100)}%</span>
      <button className="action" aria-label="Zoom in" onClick={()=>setZoom(z=>Math.min(2,z+.15))}>+</button>
      <button className="action" onClick={()=>{reset();setZoom(Math.min(1,Math.max(.7,window.innerHeight*.76/h)))}}>Fit</button>
      <button className="action" onClick={reset}>Reset</button>
      {document.fullscreenEnabled&&<button className="action" onClick={()=>document.fullscreenElement?document.exitFullscreen():ref.current.parentElement.requestFullscreen()}>Fullscreen</button>}
    </div>
    <div className="diagram-area" ref={ref} role="group" tabIndex={0} aria-label={flow?'Execution flow':'Component connections'}>
      <svg viewBox={'0 0 '+w+' '+h} width={w*zoom} height={h*zoom} style={{maxWidth:'none'}} aria-label={flow?'Partial workflow':'Component map'}>
        <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
          <path d="M0 0 L7 3.5 L0 7 Z" fill="var(--accent)"/></marker></defs>
        {arrows.map(({from,to,verb,inferred})=>{
          const a=boxes.get(from),b=boxes.get(to);
          const mid=(a.y+a.h+b.y)/2;
          return <g key={to}>
            <path d={'M'+a.x+' '+(a.y+a.h)+' V'+(mid-6)+' H'+b.x+' V'+(b.y-2)}
              stroke="var(--accent)" fill="none" strokeWidth="1.8" strokeDasharray={inferred?'5 4':undefined} markerEnd={'url(#'+marker+')'}/>
            {verb && <text x={b.x+(b.x>w/2?-10:10)} y={mid+9} textAnchor={b.x>w/2?'end':'start'} fontSize="13" fill="var(--muted)">{verb}</text>}
          </g>;
        })}
        {[...boxes].map(([id,{x,y,bw,h,decision,split}])=>{
          const node=nodes?.find(n=>n.name===id);
          const step=flow?.steps[id];
          const end=flow && !arrows.some(e=>e.from===id);
          const active=selected===id;
          const detail=flow?(id===0?'Start':end?'End of trace':'Step '+(id+1)):node.files.length+' file'+(node.files.length===1?'':'s');
          const full=!flow?id:decision?step.question:id===0?flow.title:step.label;
          const label=full.length>(decision?19:split?32:48)?(decision?'Check condition':'View step '+(id+1)):full;
          const shape={stroke:active?'var(--accent)':'var(--muted)',strokeWidth:active?2:1.2,fill:active||decision?'var(--tint)':'var(--paper)'};
          return <g key={id} transform={'translate('+(x-bw/2)+' '+y+')'}>
            {decision?<polygon points={bw/2+',0 '+bw+',40 '+bw/2+',80 0,40'} {...shape}/>:
              <rect width={bw} height={h} rx={flow&&(id===0||end)?28:7} {...shape}/>}
            <foreignObject width={bw} height={h}>
              <button className="diagram-label" title={full} aria-pressed={active} onClick={()=>onSelect(id)}>
                {!decision && <small>{detail}</small>}
                <strong>{label}</strong>
              </button>
            </foreignObject>
          </g>;
        })}
      </svg>
    </div>
  </div>;
}

function Simple({simple,repo}){
  const {nodes,links,unresolved}=simple;
  const [,go]=useSearchParams();
  const linked=nodes.filter(n=>links.some(e=>e.from===n.name||e.to===n.name));
  const main=linked.length>3?linked.filter(n=>n.name!=='External packages'):linked.length?linked:nodes;
  const rest=nodes.filter(n=>!main.includes(n));
  const layout=layers(main,links.filter(l=>main.some(n=>n.name===l.from)&&main.some(n=>n.name===l.to)));
  const [selected,select]=useState(layout.rows[0]?.[0]);
  const node=nodes.find(n=>n.name===selected);
  if(!node)return <p>No supported modules were indexed. Use Files to inspect what is available.</p>;
  const related=links.filter(l=>l.from===selected||l.to===selected);
  return <>
    <div className="map-grid">
      <div>
        <Drawing layout={layout} nodes={nodes} selected={selected} onSelect={select}/>
        {!!rest.length && <div className="actions support">Also indexed {rest.map(n=><button key={n.name} className="action" aria-pressed={n===node} onClick={()=>select(n.name)}>{n.name}</button>)}</div>}
      </div>
      <aside className="inspect">
        <h3>{selected}</h3>
        <p>{node.purpose}</p>
        {!!node.packages && <p>{node.packages.join(', ')}</p>}
        {!!node.tech.length && <p>Technologies · {node.tech.join(', ')}</p>}
        <h3>Connections</h3>
        {related.length?related.map(e=><div key={e.from+e.to}>{e.from} {e.verb} {e.to} <SourceLink {...e}/></div>):<p>No direct link to another group was found.</p>}
        <h3>Important files</h3>
        {node.files.slice(0,5).map(path=><div key={path}><SourceLink path={path} snapshot={repo.snapshot}/></div>)}
        {node.files.length>5 && <details><summary>All other files ({node.files.length-5})</summary>{node.files.slice(5).map(path=><div key={path}><SourceLink path={path}/></div>)}</details>}
        <div className="actions"><button className="repo-link" onClick={()=>go({tab:'Architecture',view:'Dependencies',node:node.files[0]})}>View dependencies</button>
          <button className="repo-link" onClick={()=>go({tab:'Ask CodeAtlas',context:'file:'+node.files[0],prompt:'Explain the role of '+node.files[0]})}>Ask about this file</button></div>
      </aside>
    </div>
    <div className="byline">Roles are inferred. Solid arrows show imports and dashed arrows show inferred links. {unresolved} unresolved references. {links.length>layout.arrows.length && 'Select a group to see additional connections.'}</div>
    <section className="walk"><h2>How these components work together</h2>
      <ol>{layout.rows.flat().slice(0,8).map(name=>{
        const n=nodes.find(n=>n.name===name);
        const targets=links.filter(l=>l.from===name && !l.inferred).map(l=>l.to);
        return <li key={name}><strong>{name}</strong> · {n.purpose} {targets.length?'It imports from '+targets.join(', ')+'.':''} <SourceLink path={n.files[0]}/></li>;
      })}</ol>
    </section>
    <Explanation repo={repo} kind="architecture"/>
  </>;
}

export function Architecture({graph,repo,view,simple,cycles}) {
  const internal=graph.edges.filter(e=>e.kind==='internal');
  return <div className="architecture">
    <h2>System architecture</h2>
    {view==='System overview'?<>
      <p>Select a group to explore its files. The map shows code relationships. Use Workflows to follow execution.</p>
      <Simple simple={simple} repo={repo}/>
    </>:<><Network graph={graph} repo={repo} impactOpen={view==='Change impact'}/><details><summary>Circular dependencies · {cycles.length}</summary>{cycles.map((group,i)=><div key={i}>{group.map(path=><SourceLink key={path} path={path}/>)}</div>)}</details></>}
    <details><summary>Dependency list and package evidence</summary><h2>Module dependencies</h2>
    <p>JavaScript and TypeScript · {internal.length} resolved internal references</p>
    <Relations title="Module connections" rows={internal.map(e=>({
      left:<SourceLink path={e.from} start={e.start}/>, right:<SourceLink path={e.to}/>,verb:e.type,evidence:e
    }))}/>
    {['external','unresolved'].map(kind=>{
      const rows=graph.edges.filter(e=>e.kind===kind);
      return <details key={kind} className="component">
        <summary>{kind==='external'?'External package candidates':'Unresolved imports'} · {rows.length}</summary>
        {rows.map((e,i)=><div key={i}>{e.specifier||'Nonliteral or excluded'} · <SourceLink path={e.from} start={e.start}/></div>)}
      </details>;
    })}
    {!!graph.manifests?.length && <details className="component"><summary>Declared packages · {graph.manifests.length}</summary>
      {graph.manifests.map(m=><div key={m.path+':'+m.name}>{m.name} · <SourceLink path={m.path}/></div>)}
    </details>}
    {graph.skipped.length>0 && <p>Could not parse {graph.skipped.length} files.</p>}</details>
  </div>;
}

export function Workflows({graph,repo,guide}){
  const [params,go]=useSearchParams();
  const choices=[...graph.workflows].sort((a,b)=>b.score-a.score);
  const flow=choices.find(w=>w.id===params.get('flow'))||choices[0];
  if(!flow)return <section><h2>Where to follow the source</h2><p>No supported execution path could be established. These files provide a reading path.</p>
    {guide.reading.map(f=><p key={f.path}><SourceLink {...f}/>{f.reason}</p>)}
    <button className="action" onClick={()=>go({tab:'Files'})}>Open file explorer</button></section>;
  return <>
    <div className="bar"><h2>What happens when someone uses this project?</h2>
      <select aria-label="Execution workflow" value={flow.id} onChange={e=>go({tab:'Workflows',flow:e.target.value})}>
        {choices.map(w=><option key={w.id} value={w.id}>{w.test?'Test · ':''}{w.title} · {w.path} L{w.steps[0].start}</option>)}
      </select></div>
    <p>{flow.name} · <SourceLink path={flow.path} start={flow.steps[0].start}/>{flow.test && 'Test example only'}</p>
    <div className="byline">Partial workflow inferred from source. Branches are alternatives. Calls, middleware exits and runtime results may differ.</div>
    <Walkthrough key={'trace-'+flow.id} flow={flow} repo={repo}/>
    <button className="action" onClick={()=>go({tab:'Ask CodeAtlas',context:'workflow:'+flow.id})}>Ask about this workflow</button>
    <Explanation key={flow.id} repo={repo} kind="workflow" target={flow.id}/>
  </>;
}

function Walkthrough({flow,repo}){
  const [selected,set]=useState(0);
  const focus=flow.steps[selected];
  return <section className="flow guide-flow">
    <div className="map-grid">
      <Drawing flow={flow} layout={chart(flow)} onSelect={set} selected={selected}/>
      <aside className="inspect">
        <h3>{selected+1}. {focus.question||focus.label}</h3>
        <p>{focus.why}</p>
        <SourceLink {...focus} snapshot={repo.snapshot}/>
        {focus.preview && <pre>{focus.preview}</pre>}
        {focus.related && <p>Imported from <SourceLink path={focus.related}/></p>}
      </aside>
    </div>
    <div className="walk"><h2>Step by step</h2>
      <ol>{flow.steps.map(s=>{
        let edge=flow.edges.find(e=>e.to===s.id);
        while(edge && !edge.branch)edge=flow.edges.find(e=>e.to===edge.from);
        return <li className="step" key={s.id}>
          <strong>{edge?.branch && 'If '+edge.branch.toLowerCase()+' · '}{s.question||s.label}</strong>
          <p>{s.why}</p><SourceLink {...s} snapshot={repo.snapshot}/>
          {s.related && <>Imported from <SourceLink path={s.related}/></>}
        </li>;
      })}</ol>
    </div>
  </section>;
}
