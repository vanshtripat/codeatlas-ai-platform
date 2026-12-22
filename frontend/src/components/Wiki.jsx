import {useState} from 'react'
import {SourceLink} from './Intelligence'

function DataFlow({paths}){
  const [index,choose]=useState(0)
  const {steps}=paths[index]
  return <>
    <p>Source statements are confirmed. The arrows show a possible execution order. Runtime values and persistent storage remain unverified.</p>
    <select aria-label="Data path" value={index} onChange={e=>choose(Number(e.target.value))}>
      {paths.map((p,i)=><option key={i} value={i}>{p.title} ({p.steps[0].path})</option>)}
    </select>
    <figure className="data-path" aria-label="Data flow diagram">
      {steps.map((s,i)=><div key={i}>{i>0&&<div className="arrow">{s.branch} ↓</div>}
        <div className="station"><small>{s.stage}</small><strong>{s.label}</strong></div></div>)}
    </figure>
    <h3>Follow the data</h3>
    <ol>{steps.map((s,i)=><li key={i}>{s.why} <SourceLink {...s}/></li>)}</ol>
  </>
}

export function Chapter({tab,info,graph}){
  const g=info.guide
  return <article className="guide"><section><h2>{tab}</h2>
    {tab==='Data Flow'&&<DataFlow paths={g.paths}/>}
    {tab==='Core Components'&&graph.components.map(c=><section key={c.name}>
      <h3>{c.name}</h3><p>Inferred role · {c.responsibility}</p>
      {c.files.slice(0,10).map(path=><div key={path}><SourceLink path={path}/> {graph.exportsFound.filter(e=>e.path===path).slice(0,5).map(e=>e.name).filter(Boolean).join(', ')}</div>)}
    </section>)}
    {tab==='API Documentation'&&graph.workflows.filter(f=>!f.test&&/^[A-Z]+ \//.test(f.name)).map(f=><section key={f.id}>
      <h3>{f.name}</h3><p>{f.steps.slice(1).map(s=>s.label).join(' · ')}</p>
      <SourceLink path={f.path} start={f.steps[0].start}/>
    </section>)}
    {tab==='Database Structure'&&g.schemas.map((s,i)=><section key={i}>
      <h3>Mongoose schema</h3><p>Top-level field names describe the shape of a document.</p>
      <code>{s.fields.join(', ')}</code> <SourceLink {...s}/>
    </section>)}
    {tab==='Reading Guide'&&<ol>{g.reading.map(r=><li key={r.path}><SourceLink {...r}/> {r.reason}</li>)}</ol>}
    {tab==='Dependencies'&&g.technologies.map(t=><section key={t.name}><h3>{t.name}</h3>
      <p>{t.purpose}</p>{t.method} <SourceLink path={t.path}/></section>)}
    {tab==='Getting Started'&&<>
      {!!g.tools.length&&<p>Tools · {g.tools.join(', ')}</p>}
      {!!g.env.length&&<p>Configuration names · {g.env.join(', ')}</p>}
      {!!g.scripts.length&&<p>Available package scripts · {g.scripts.join(', ')}</p>}
      <p>Review the source before running any command.</p>
      {g.setup.map((s,i)=><section key={i}><pre>{s.command}</pre><SourceLink path={s.path}/></section>)}
    </>}
  </section></article>
}
