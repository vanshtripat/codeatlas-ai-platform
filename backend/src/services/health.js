// A strongly connected group consists of files that can all reach each other.
function cycles(graph) {
  const next=new Map(graph.nodes.map(p=>[p,new Set()]));
  for(const e of graph.edges) if(e.to) next.get(e.from).add(e.to);
  const reach=new Map();
  for(const path of graph.nodes) {
    const seen=new Set(next.get(path));
    for(const p of seen) for(const dest of next.get(p)) seen.add(dest);
    reach.set(path,seen);
  }
  const groups=[],done=new Set();
  for(const [path,seen] of reach) if(!done.has(path)&&seen.has(path)){
    const group=[...seen].filter(p=>reach.get(p).has(path));
    group.forEach(p=>done.add(p));groups.push(group);
  }
  return groups;
}
function health(files,graph) {
  const paths=files.map(f=>f.path);
  const callers=new Map();
  for(const e of graph.edges) if(e.to) {
    if(!callers.has(e.to)) callers.set(e.to,new Set());
    callers.get(e.to).add(e.from);
  }
  const sizes=files.map(f=>Buffer.byteLength(f.content));
  return {
    generated:new Date(),cycles:cycles(graph),
    sizes:[sizes.filter(n=>n<4096).length,sizes.filter(n=>n>=4096&&n<32768).length,sizes.filter(n=>n>=32768).length],
    large:paths.filter((_,i)=>sizes[i]>=32768),
    hubs:[...callers].filter(([,set])=>set.size>=5).map(([path,set])=>({path,count:set.size})),
    unresolved:graph.edges.filter(e=>e.kind==='unresolved'&&e.specifier?.startsWith('.')),
    tests:paths.filter(p=>/(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.|(^|\/)test_/i.test(p)),
    docs:paths.filter(p=>/(^|\/)(readme\b|docs\/)|\.md$/i.test(p)),
    config:paths.filter(p=>/(^|\/)(package\.json|tsconfig.*json|.*\.config\.[\w]+|pyproject\.toml|go\.mod)$/i.test(p))
  };
}
module.exports=health;
