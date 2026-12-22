// Reverse breadth-first search visits each importer at its shortest distance.
function explore(graph,path) {
  if(!graph.nodes.includes(path)) return null;
  const reverse=new Map();
  for(const edge of graph.edges) if(edge.kind==='internal') {
    if(!reverse.has(edge.to)) reverse.set(edge.to,new Set());
    reverse.get(edge.to).add(edge.from);
  }
  const seen=new Set([path]), queue=[{path,depth:0}];
  let truncated=false;
  for(const current of queue) {
    for(const from of reverse.get(current.path)||[]) {
      if(seen.has(from)) continue;
      if(current.depth>=5 || seen.size>=51) {truncated=true;continue;}
      seen.add(from);
      queue.push({path:from,depth:current.depth+1});
    }
  }
  return {incoming:[...reverse.get(path)||[]],outgoing:graph.edges.filter(e=>e.from===path),
    affected:queue.slice(1),truncated,
    groups:graph.components.filter(c=>c.files.some(f=>seen.has(f))).map(c=>c.name),
    flows:graph.workflows.filter(w=>w.steps.some(s=>seen.has(s.path)||seen.has(s.related))).map(w=>w.name)};
}
module.exports=explore;
