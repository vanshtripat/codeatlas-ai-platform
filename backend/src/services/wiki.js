const {architecture}=require('./architecture');
const {sensitive}=require('./githubService');

// Follow one branch at a time. An import alone is never evidence of data movement.
function dataPaths(flows){
  const paths=[];
  for(const flow of flows.filter(f=>!f.test).sort((a,b)=>b.score-a.score)){
    const http=/^[A-Z]+ \//.test(flow.name);
    const startup=flow.name==='Module startup';
    const parents=new Map(flow.edges.map(e=>[e.to,e]));
    for(const end of flow.steps){
      if(!/^(Return |Send |Render |Redirect |Raise |Call .*?\.(save|create|findOne|findById|updateOne|insertOne)\b)/.test(end.label))continue;
      const steps=[];
      let current=end;
      while(current){
        const edge=parents.get(current.id);
        const stage=current.id===0?(http?'HTTP request':startup?'Module initialization':'Function call'):
          /^Call .*\.(save|create|findOne|findById|updateOne|insertOne)\b/.test(current.label)?'Possible storage access':
          current.id===end.id?'Output':'Processing';
        const {label,path,start,why}=current;
        if(!label.startsWith('Load '))steps.unshift({stage,label,path,start,why,branch:edge?.branch});
        current=edge&&flow.steps[edge.from];
      }
      if(steps.length>1)paths.push({title:flow.title+' / '+end.label,steps});
      if(paths.length===24)return paths;
    }
  }
  return paths;
}

function analyze(files){
  const schemas=[];
  const graph=architecture(files,(path,node)=>{
    if(schemas.length>=20||node.type!=='NewExpression'||node.callee?.property?.name!=='Schema'||
      node.callee.object?.name!=='mongoose'||node.arguments[0]?.type!=='ObjectExpression')return;
    const fields=node.arguments[0].properties.map(p=>!p.computed&&p.key?.name)
      .filter(name=>name&&name.length<80&&!sensitive(name)).slice(0,30);
    schemas.push({path,start:node.loc.start.line,fields});
  });
  return {graph,schemas};
}
module.exports={analyze,dataPaths};
