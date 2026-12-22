const {createHash}=require('node:crypto');
const {eligible}=require('./intelligence');
const {limits}=require('./explanationContext');

const stop=new Set('how what when why who which where this that the does did can you please tell show explain about from into and for with are there here any use used using work works this these those file files function our its could would should find have has get give handle handled'.split(' '));
function terms(text) {
  return (text.replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').replace(/([a-z0-9])([A-Z])/g,'$1 $2')
    .toLowerCase().match(/[a-z0-9]{2,80}/g)||[]).filter(t=>!stop.has(t));
}
// Light morphological normalization supplements the unmodified BM25 tokens.
function stem(t){
  return t.length<5?t:t.replace(/ies$/,'y').replace(/(ing|ed|es|s)$/,'').replace(/e$/,'');
}
const generic=new Set('is an do to of in on as at by be it or if my me us app application code module support implement implemented configured configuration configure setting settings defined located processing processed registered initialized controller service platform system setup defined live called setup handling'.split(' '));
const families=['authentication auth login signin authenticate session','validate validation validated check','install installation setup','configuration config configure settings','error exception failure','dependencies dependency require package manifest','database db mongoose mongodb connect connection connected',
  'start startup entry begin bootstrap main server index','repository project overview readme structure architecture beginner first',
  'password bcrypt compare compared hash','dependencies depend imports import impact affected change'];
function build(files,graph,revision={}) {
  const chunks=[],freq=new Map();
  const symbols=new Map(graph.symbols.map(s=>[s.path+'#'+s.start,s.name]));
  for(const file of files.filter(eligible)) {
    const {path,content}=file;
    const lines=content.split('\n');
    const hash=createHash('sha256').update(content).digest('hex');
    for(let i=0;i<lines.length && chunks.length<3200;) {
      const start=i+1, symbol=symbols.get(path+'#'+start);
      const excerpt=[];
      let size=0;
      while(i<lines.length && excerpt.length<65) {
        const line=lines[i];
        if(excerpt.length && (size+line.length>limits.perFile || /^#{1,6} |^(export |default |async )*(class|function|def|func|interface|type) |^\[[\w.-]+\]$|^\s*(app|router)\./.test(line)
          || (!/^\s/.test(line) && symbols.has(path+'#'+(i+1)) && (excerpt.length>=10||/=>|function/.test(line))))) break;
        excerpt.push(line.slice(0,limits.perFile));
        size+=line.length+1;i++;
      }
      const end=i;
      if(i<lines.length && excerpt.length>10 && (excerpt.length===65||size+lines[i].length>limits.perFile)
        && !symbols.has(path+'#'+(i+1)) && !/^#|^(export |async )*(class|function|def|func) /.test(lines[i])) i-=4;
      const body=excerpt.join('\n');
      if(!body.trim()) continue;
      const tf=new Map(), words=terms(body);
      for(const t of words) tf.set(t,(tf.get(t)||0)+1);
      for(const t of tf.keys()) freq.set(t,(freq.get(t)||0)+1);
      chunks.push({...revision,path,start,end,roots:new Set(words.map(stem)),symbol,hash,language:file.language||path.split('.').pop(),
        body,tf,length:words.length,filename:terms(path.split('/').pop()),directory:terms(path),names:terms(symbol||'')});
    }
  }
  const average=chunks.reduce((n,c)=>n+c.length,0)/(chunks.length||1)||1;
  return {chunks,graph,freq,average};
}
function retrieve(index,question,context='',history=[]) {
  const {chunks,graph,freq,average}=index;
  const [type,...rest]=context.split(':');
  const target=rest.join(':');
  const flow=type==='workflow' && graph.workflows.find(w=>w.id===target);
  const focus=type==='file' && graph.nodes.includes(target)?[target]:
    type==='component'?graph.components.find(c=>c.name===target)?.files:
    flow?[flow.path,...flow.steps.map(s=>s.related).filter(Boolean)]:[];
  if(context && (!focus?.length || !chunks.some(c=>focus.includes(c.path)))) return null;
  const weights=new Map();
  const add=(t,w)=>weights.set(t,Math.max(weights.get(t)||0,w));
  for(const t of terms(question).slice(0,40)) {
    add(t,1);
    for(const family of families) if(family.split(' ').includes(t))
      for(const other of family.split(' ')) add(other,.38);
  }
  if(!weights.size || /\b(it|that|those|also|then|there|its|they|this|password)\b/i.test(question))
    for(const t of terms(history.at(-1)||'').slice(0,12)) add(t,.16);
  const exact=(question.toLowerCase().match(/[a-z0-9_./-]{2,}/g)||[]).map(t=>t.replace(/\.$/,''));
  const query=[...new Set(terms(question))].filter(t=>!generic.has(t)).slice(0,32);
  const docs=/\b(how (do|can|to)|install|usage|documentation|guide|policy|protect|configure|example|tutorial|setup|read first)\b/i.test(question);
  const identifiers=new Set(question.match(/\b(?:[a-z]+[A-Z]\w*|[A-Z][a-z]+[A-Z]\w*|\w+_\w+)\b/g)||[]);
  const supported=new Set();
  const expansion=[...weights].filter(([,w])=>w===.38).map(([t])=>t);
  let aligned=false;
  const ranked=chunks.map(c=>{
    let score=focus.includes(c.path)?12:0;
    if(flow && flow.path===c.path && c.start<=flow.steps[0].start && c.end>=flow.steps[0].start) score+=20;
    const path=c.path.toLowerCase();
    const filename=path.split('/').pop();
    const named=exact.includes(path)||exact.includes(filename);
    const symbol=c.symbol && exact.includes(c.symbol.toLowerCase());
    const route=exact.some(t=>t.startsWith('/')&&t.length>1&&c.body.includes(t));
    const declared=[...identifiers].some(t=>c.body.includes(t)&&c.body.split('\n').some(l=>l.includes(t)&&/\b(function|type|class|interface|def|const|export)\b/.test(l)));
    if(named||symbol||route||declared) aligned=true;
    score+=(named?35:0)+(symbol?18:0)+(route?18:0)+(declared?12:0);
    let hits=0;
    for(const t of query) {
      if(c.roots.has(stem(t))||c.directory.includes(t)||c.names.includes(t)){
        supported.add(t);hits++;
        if(!c.tf.has(t))score+=1.6;
      }
    }
    if(hits) {
      score+=hits*hits*1.3;
      if(docs && /\.(md|rst|mdx)$/.test(path))score+=6+hits*2;
      if(/\.d\.ts$/.test(path)&&/\b(type|interface|typings)\b/i.test(question))score+=12;
      if(/\b(test|tests)\b/i.test(question)&&/test/.test(path))score+=5;
      if(c.names.some(n=>query.some(q=>stem(q)===stem(n))))score+=4;
    }
    for(const [t,w] of weights) {
      const count=c.tf.get(t)||0;
      const idf=Math.log(1+(chunks.length-(freq.get(t)||0)+.5)/((freq.get(t)||0)+.5));
      score+=w*(idf*count*2.2/(count+1.2*(.25+.75*c.length/average))+
        (c.names.includes(t)?6:0)+(c.filename.includes(t)?5:c.directory.includes(t)?2:0));
    }
    return {c,score,hits};
  });
  const sort=(a,b)=>b.score-a.score||a.c.path.localeCompare(b.c.path)||a.c.start-b.c.start;
  ranked.sort(sort);
  if(!ranked[0]?.score) return [];
  // Context and incidental stop-word matches alone cannot establish a new topic.
  const conceptual=terms(question).some(t=>families.some(f=>f.split(' ').includes(t))) &&
    ranked.some(({c})=>expansion.some(t=>c.tf.has(t)||c.directory.includes(t)));
  const needs=Math.max(1,Math.ceil(query.length*.4));
  if(!aligned && supported.size<needs && !(conceptual&&query.length<=2) &&
    !(query.length===0 && (focus.length||history.length||conceptual))) return [];
  if(!aligned && /\b[A-Z]{2,}\b/.test(question) &&
    query.some(t=>t.length>=4 && question.includes(t.toUpperCase())&&!supported.has(t))) return [];
  // Walk only resolved edges. Use a small boost, never manufacture a hit.
  const distance=new Map([[ranked[0].c.path,0]]);
  for(const [path,d] of distance) if(d<2) for(const e of graph.edges){
    const next=e.to && (e.from===path?e.to:e.to===path?e.from:null);
    if(next && !distance.has(next)&&distance.size<17) distance.set(next,d+1);
  }
  for(const row of ranked) if(row.hits && distance.get(row.c.path)) row.score+=2/distance.get(row.c.path);
  const distinct=new Set(),later=[];
  const first=ranked.sort(sort).filter(row=>{
    if(distinct.has(row.c.path)){later.push(row);return false}
    distinct.add(row.c.path);return true;
  });
  const evidence=[],sizes=new Map();
  for(const {score,c} of [...first,...later]) {
    if(evidence.length>=16) break;
    if(!score) continue;
    const prior=evidence.filter(e=>e.path===c.path);
    if(prior.length>=3||prior.some(e=>Math.min(c.end,e.end)-Math.max(c.start,e.start)+1>0.5*(c.end-c.start+1)))continue;
    if(!sizes.has(c.path) && sizes.size>=Math.min(limits.files,12)) continue;
    const used=sizes.get(c.path)||0;
    if(used+c.body.length>limits.perFile) continue;
    const item={evidence:'E'+String(evidence.length+1).padStart(2,'0'),path:c.path,start:c.start,end:c.end,text:c.body};
    if(JSON.stringify([...evidence,item]).length>Math.min(limits.total,24000)) continue;
    sizes.set(c.path,used+c.body.length);
    evidence.push(item);
  }
  return evidence;
}
module.exports={terms,build,retrieve};
