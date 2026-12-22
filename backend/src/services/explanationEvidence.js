const {architecture}=require('./architecture');
const ctx=require('./explanationContext');

// Parse complete selected files so a workflow starting inside a block retains
// its bindings. Only names visible in the authorized excerpt can be cited.
function prepare(type,context,files,graph,flow){
  const excerpts=new Map(context.map(f=>[f.path,f]));
  const uses=new Map(context.map(f=>[f.path,new Set()]));
  const calls=new Map(context.map(f=>[f.path,new Set()]));
  const packages=new Map(context.map(f=>[f.path,new Set()]));
  const imports=new Map(context.map(f=>[f.path,new Set()]));
  const routes=new Map(context.map(f=>[f.path,new Set()]));
  const selected=files?files.filter(f=>excerpts.has(f.path)):
    context.map(f=>({path:f.path,content:f.lines.join('\n')}));
  function relative(f,line){return line-(files?(f.firstLine||1)-1:0)}
  const {symbols}=architecture(selected,(path,node)=>{
    if(!node.loc) return;
    const f=excerpts.get(path);
    const line=f.lines[relative(f,node.loc.start.line)-1];
    if(!line) return;
    if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'){
      const url=node.arguments[0];
      const method=node.callee.property.name;
      if(['router','app','server'].includes(node.callee.object.name)&&!node.callee.computed&&
        ['get','post','put','patch','delete'].includes(method)&&url?.type==='StringLiteral'&&
        url.loc.end.line===node.loc.start.line&&url.loc.end.column<=line.length)
        routes.get(path).add(method.toUpperCase()+' '+url.value);
    }
    if(node.type==='CallExpression'||node.type==='OptionalCallExpression'){
      const callee=node.callee;
      if(callee.loc.end.line===node.loc.start.line&&callee.loc.end.column<=line.length){
        const invoked=calls.get(path);
        invoked.add(line.slice(callee.loc.start.column,callee.loc.end.column).replace(/\?\./g,'.'));
        if(!callee.computed&&callee.property?.name) invoked.add(callee.property.name);
      }
    }
    if(node.loc.start.line!==node.loc.end.line||node.loc.end.column>line.length) return;
    const names=uses.get(path);
    if(['ImportSpecifier','ImportDefaultSpecifier','ImportNamespaceSpecifier'].includes(node.type))
      imports.get(path).add(node.local.name);
    const spec=node.type==='ImportDeclaration'?node.source?.value:
      node.type==='CallExpression'&&node.callee.name==='require'?node.arguments[0]?.value:null;
    if(typeof spec==='string') {
      imports.get(path).add(spec);
      if(!spec.startsWith('.')) packages.get(path).add(spec);
    }
    if(node.type==='VariableDeclarator'&&node.init?.callee?.name==='require'&&node.id.name)
      imports.get(path).add(node.id.name);
    if(node.type==='Identifier') names.add(node.name);
    if(['MemberExpression','OptionalMemberExpression'].includes(node.type)){
      const member=line.slice(node.loc.start.column,node.loc.end.column).replace(/\?\./g,'.');
      if(/^[\w$]+(?:\.[\w$]+)+$/.test(member)) names.add(member);
    }
  });
  const catalog=new Map();
  let count=0;
  const input=context.map(f=>{
    const {path,evidence,lines}=f;
    if(path.split('/').pop()==='package.json'){
      try {
        const manifest=JSON.parse(lines.join('\n'));
        for(const group of ['dependencies','devDependencies','peerDependencies','optionalDependencies'])
          for(const name of Object.keys(manifest[group]||{})) packages.get(path).add(name);
      } catch { /* Incomplete manifest. */ }
    }
    catalog.set(evidence,{path,packages:packages.get(path),imports:imports.get(path),routes:routes.get(path),evidence,
      start:1,end:lines.length,symbol:'',uses:uses.get(path),calls:calls.get(path)});
    const declarations=[];
    for(const decl of symbols){
      if(count>=48||declarations.length>=8) break;
      if(decl.path!==path||!/^[$\w]{1,100}$/.test(decl.name)) continue;
      const start=relative(f,decl.start);
      if(!lines[start-1]?.split(/[^\w$]+/).includes(decl.name)) continue;
      const id=evidence+'S'+(declarations.length+1);
      catalog.set(id,{path,evidence,start,end:start,symbol:decl.name});
      declarations.push({id,name:decl.name});
      count++;
    }
    return {evidence,path,lines,declarations};
  });
  // Only send edges with a visible source line and a selected destination.
  if(graph && ['architecture','repository'].includes(type)) {
    for(const item of input){
      const f=excerpts.get(item.path);
      item.dependencies=graph.edges.filter(e=>e.from===item.path && e.start<=f.lines.length &&
        e.specifier && f.lines[e.start-1]?.includes(e.specifier) &&
        (e.kind==='external'||excerpts.has(e.to))).slice(0,8).map(e=>e.to||e.specifier);
    }
  }
  if(flow) input[0].steps=flow.steps.filter(s=>s.path===flow.path &&
    s.start<(context[0].firstLine||1)+input[0].lines.length).map(s=>s.label);
  const evidenceIds=[...catalog.keys()];
  const headings=ctx.fields[type];
  const schema=structuredClone(ctx.responseJsonSchema);
  const properties=schema.properties.sections.items.properties;
  properties.heading={type:'string',enum:headings};
  properties.references.items={type:'string',enum:evidenceIds};
  const systemInstruction=ctx.instructions(type,true)+(type==='workflow'?
    ' Explain only the supplied partial execution trace starting in the first file. Distinguish branches and stop at unknown calls.':
    type==='architecture'?' Explain the supplied dependency graph. A module reference alone does not prove runtime calls. Cite both files when naming an internal relationship.':
    type==='repository'?' Describe intended users, the problem, important folders, data movement and where a beginner should start. Do not assume an application framework.':'');
  return {sourceCode:JSON.stringify(input),headings,evidenceIds,
    explanation:{systemInstruction,responseJsonSchema:schema,maxOutputTokens:ctx.limits.output},
    validateResult:value=>ctx.validate(value,type,context,catalog)};
}
module.exports={prepare};
