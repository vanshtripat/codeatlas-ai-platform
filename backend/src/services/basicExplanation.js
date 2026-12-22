const {eligible,inspect,role}=require('./intelligence');
const health=require('./health');
const list=values=>[...new Set(values.filter(Boolean))].slice(0,10).join(', ')||'Not established by the indexed files.';

function basicExplanation(repo,files,graph,job,flow){
  const safe=files.filter(eligible);
  const paths=new Set(safe.map(f=>f.path));
  const info=inspect(safe,repo,graph.edges);
  const sections=[];
  function add(heading,text,items=[]){
    const references=items.filter(i=>paths.has(i.path)).slice(0,4).map(({path,start=1,end=start})=>({path,start,end}));
    sections.push({heading,text:text.slice(0,650),references});
  }
  const edges=graph.edges.filter(e=>paths.has(e.from));
  const entries=safe.filter(f=>role(f.path)==='Entry points');
  if(flow){
    for(const step of flow.steps){
      const edge=flow.edges.find(e=>e.to===step.id);
      const branch=edge?.branch?'If step '+(edge.from+1)+' is '+edge.branch.toLowerCase()+', ':'';
      add('Step '+(step.id+1),branch+step.label,[step]);
    }
    add('Limitations','This partial trace shows source order. Branches are alternatives and runtime values are unknown.');
  } else if(job.kind==='file'){
    const file=safe.find(f=>f.path===job.target);
    if(!file) return [];
    const here=item=>item.path===file.path;
    const imports=edges.filter(e=>e.from===file.path);
    const callers=edges.filter(e=>e.to===file.path);
    add('Likely role',role(file.path)==='Other'?'The path alone does not establish a purpose.':role(file.path)+' (inferred from the path).',[file]);
    add('Imports and dependencies',list(imports.map(e=>e.to||e.specifier)),imports.map(e=>({path:e.from,start:e.start})));
    const symbols=graph.symbols.filter(here);
    add('Functions, classes and variables',list(symbols.map(s=>s.name)),symbols);
    const exports=graph.exportsFound.filter(here);
    add('Exports',exports.length?exports.length+' export statements detected.':'No exports identified by the parser.',exports);
    add('Referenced by',list(callers.map(e=>e.from)),callers.map(e=>({path:e.from,start:e.start})));
  } else {
    const readme=safe.find(f=>/(^|\/)readme\b/i.test(f.path));
    if(job.kind==='repository'){
      const lines=readme?.content.split(/\r\n?|\n/)||[];
      const i=lines.findIndex(l=>/^[\w*]/.test(l.trim())&&l.length>20&&!l.includes('http'));
      if(repo.description) add('Description',repo.description);
      if(i>=0) add('From the README',lines[i].slice(0,420),[{path:readme.path,start:i+1}]);
      else if(!repo.description) add('Purpose','The available documentation does not establish the intended use.');
      add('Indexed source',info.indexed+' eligible files. Languages and tools include '+list([...Object.keys(info.languages),...info.technologies.map(t=>t.name)]));
      const checks=health(safe,graph);
      add('Code health',checks.tests.length+' likely test files and '+checks.unresolved.length+' unresolved relative imports. Configuration files · '+list(checks.config));
    }
    add('Folders',list(info.directories));
    add('Suggested reading order',list([readme?.path,...entries.map(f=>f.path),...edges.map(e=>e.from)]),[...(readme?[readme]:[]),...entries]);
    add('Possible entry points',list(entries.map(f=>f.path)),entries);
    const internal=edges.filter(e=>e.kind==='internal'&&paths.has(e.to));
    add('Internal references',internal.length?list(internal.map(e=>e.from+' imports '+e.to)):'No internal imports resolved.',internal.map(e=>({path:e.from,start:e.start})));
    add('External modules',list([...edges.filter(e=>e.kind==='external').map(e=>e.specifier),...graph.manifests.map(m=>m.name)]));
    add('Execution',list(graph.workflows.map(w=>w.name)),graph.workflows.map(w=>w.steps[0]));
  }
  add('Coverage',repo.coverage==='partial'?'Partial index. Skipped files can change the picture.':'Static checks can miss dynamic references and cannot confirm runtime behavior.');
  return sections;
}
module.exports=basicExplanation;
