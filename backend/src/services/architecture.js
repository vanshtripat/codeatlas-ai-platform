const {parse}=require('@babel/parser');
const {dirname,join,extname}=require('node:path').posix;
const {role}=require('./intelligence');
const {sensitive}=require('./githubService');
const extensions=['.js','.jsx','.ts','.tsx','.mjs','.cjs','.json'];
function resolve(from,spec,paths) {
  if(!spec || spec.length>240 || sensitive(spec)) return {kind:'unresolved'};
  if(!spec.startsWith('.')) {
    const external=!/^(@\/|~|#|(?:src|app|lib|components|utils)\/)/.test(spec) && /^(?:node:|@[\w.-]+\/)?[\w-][\w.-]*(?:\/[\w./-]+)?$/.test(spec);
    return {kind:external?'external':'unresolved',specifier:spec};
  }
  const base=join(dirname(from),spec);
  const to=[base,...extensions.map(e=>base+e),...extensions.map(e=>join(base,'index'+e))]
    .find(p=>paths.has(p));
  return {kind:to?'internal':'unresolved',specifier:spec,to};
}

function route(call,file,bindings) {
  const member=call.callee;
  const method=member.property?.name;
  const [url,...handlers]=call.arguments;
  if(member.type!=='MemberExpression'||member.computed||!['app','router','server'].includes(member.object.name)||
    !['get','post','put','patch','delete'].includes(method)||url?.type!=='StringLiteral'||
    !url.value.startsWith('/')||url.value.length>120||sensitive(url.value)||!handlers.length) return;
  const name=method.toUpperCase()+' '+url.value;
  const flow=trace(file,name,url,handlers,bindings);
  if(flow) flow.end=call.loc.end.line;
  return flow;
}

// A trace follows one bounded block, splitting at the first observable decision.
function trace(file,name,url,handlers,bindings,standalone=false) {
  const steps=[],edges=[];
  const source=node=>file.content.slice(node.start,node.end).replace(/\s+/g,' ').trim();
  const short=node=>{
    const value=source(node);
    return value.length<=90 && !sensitive(value) && !/[\x00-\x1f]/.test(value)?value:'';
  };
  function step(label,node,from,why,branch='',related) {
    const id=steps.length;
    steps.push({id,label,path:file.path,start:node.loc.start.line,end:node.loc.end.line,why,related});
    if(from!==undefined) edges.push({from,to:id,branch});
    return id;
  }
  function describe(node,last,branch=''){
    const ret=node.type==='ReturnStatement';
    const decl=node.declarations?.[0];
    const value=node.argument||node.expression||decl?.init||node;
    const expr=value.type==='AwaitExpression'?value.argument:value;
    const action=expr.callee?.property?.name||expr.callee?.name;
    const call=expr.callee && short(expr.callee);
    let label,why;
    if(call && /^(res|response|reply)\./.test(call) && /^(send|json|end|sendStatus|redirect)$/.test(action)){
      const status=call.match(/\.status\((\d{3})\)/)?.[1] || (action==='sendStatus' && expr.arguments[0]?.value);
      label=status?'Send HTTP '+status:action==='json'?'Send JSON response':action==='redirect'?'Redirect caller':'Send response';
      why=status>=400?'Report the unsuccessful request so the caller can handle it.':'Send the result back to the caller using '+call+'.';
    } else if(ret && /FunctionExpression$/.test(value.type)){
      label='Return a function';
      why='Give the caller '+(value.id?.name||'a function')+' to invoke later. Its body does not run here.';
    } else if(value.type==='JSXElement'||value.type==='JSXFragment'){
      label='Describe the interface';
      why='Return the elements that React can display for this component.';
    } else if(call){
      label=(ret?'Return from ':'Call ')+call;
      why=action==='next'?'Pass control to the next handler or error handler.':
        action==='push'?'Add an item to '+(short(expr.callee.object)||'the list')+' for later use.':
        /^(findOne|findById|findMany)$/.test(action)?'Look up a matching record to use in the next step.':
        action==='useState'?'Keep a value between component updates so the screen can react to changes.':
        (decl?.id?.name?'Call '+call+' and store the result in '+decl.id.name:ret?'Give the result back to the caller':'Delegate this part of the work to '+call)+'.';
    } else if(decl){
      const names=node.declarations.map(d=>d.id?.name).filter(Boolean).slice(0,3);
      label='Prepare '+(names.join(', ')||'local values');
      why=decl.init && short(decl.init)?'Use '+short(decl.init)+' as the initial value for '+(decl.id.name||'this step')+'.':'Keep intermediate values available inside the function.';
    } else if(ret || node.type==='ThrowStatement'){
      label=ret?'Return result':'Raise an error';
      why=ret?'Finish this call'+(node.argument && short(value)?' with '+short(value):'')+'.':'Stop normal processing and pass the error to the caller.';
    } else if(expr.type==='AssignmentExpression'){
      const target=short(expr.left)||'the value';
      const wrapper=/FunctionExpression$/.test(expr.right.type);
      const callback=/callback$/i.test(target);
      label=wrapper?(callback?'Create a callback':'Create a function'):
        callback && expr.right.type==='Identifier'?'Use supplied callback':'Update '+target;
      why=wrapper?'Assign a new function to '+target+' so it can be called later.':
        'Set '+target+(short(expr.right)?' to '+short(expr.right):'')+' for subsequent use.';
    } else {
      label=node.type==='IfStatement'?'Check another condition':/^(For|While)/.test(node.type)?'Begin a loop':'Evaluate expression';
      why='This part needs closer inspection. The trace stops here.';
    }
    return step(label,node,last,why,branch,bindings.get(expr.callee?.name)?.to);
  }
  let last=step(name,url,undefined,standalone?'The caller starts this function and supplies any required inputs.':'Match the HTTP method and route so the right handler receives the request.');
  for(const handler of handlers.slice(0,6)) {
    const symbol=handler.name||handler.object?.name;
    if(symbol) {
      const final=handler===handlers.at(-1);
      last=step((final?'Handler · ':'Possible middleware · ')+symbol+(handler.property?.name?'.'+handler.property.name:''),handler,last,
        final?'This handler is registered to process the request. Its internal steps may be in another file.':'This intermediate handler can check or modify the request before passing it on. It may also stop here.','',bindings.get(symbol)?.to);
      continue;
    }
    if(!['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(handler.type)) break;
    if(!standalone) last=step('Run request handler',handler,last,'Use the request data to decide how to respond.');
    const body=handler.body;
    const nodes=body.type==='BlockStatement'?body.body:[body];
    for(const [i,node] of nodes.slice(0,7).entries()){
      if(node.type==='IfStatement'){
        const check=step('Condition',node.test,last,'Check '+(short(node.test)||'the condition in the source')+' to choose the next path.');
        const test=short(node.test);
        const type=test.match(/^typeof ([\w$]+) ===? ['"](\w+)['"]$/);
        const question=type?'Is '+type[1]+' a '+type[2]+'?':/^![\w$]+$/.test(test)?'No '+test.slice(1)+'?':test && test.length<19?test+'?':'Check condition';
        steps[check].question=question;
        if(type)steps[check].why='Check whether '+type[1]+' is a '+type[2]+' to decide which branch to follow.';
        const branches=[node.consequent,node.alternate];
        for(let b=0;b<2;b++){
          const part=branches[b];
          const list=part?(part.type==='BlockStatement'?part.body:[part]):nodes.slice(i+1);
          let parent=check;
          for(const child of list.slice(0,2)){
            parent=describe(child,parent,parent===check?(b?'False':'True'):'');
            if(!['ExpressionStatement','VariableDeclaration'].includes(child.type))break;
          }
        }
        const result=nodes[i+1];
        if(node.alternate && result?.type==='ReturnStatement' && branches.every(p=>p.type==='BlockStatement' && p.body.length<=2 && p.body.every(c=>['VariableDeclaration','ExpressionStatement'].includes(c.type)))){
          for(const edge of edges.filter(e=>e.from===check)){
            const end=edges.find(e=>e.from===edge.to)?.to??edge.to;
            describe(result,end);
          }
        }
        break;
      }
      if(!['ExpressionStatement','VariableDeclaration','ReturnStatement','ThrowStatement','CallExpression','JSXElement','JSXFragment'].includes(node.type) && body.type==='BlockStatement')break;
      last=describe(node,last);
      if(['ReturnStatement','ThrowStatement'].includes(node.type))break;
    }
    break;
  }
  if(steps.length>1) return {name,path:file.path,steps,edges};
}

function validFlow(flow,paths) {
  return flow.steps.length>1 && flow.steps.length<=24 && flow.edges.length===flow.steps.length-1 &&
    flow.steps.every((s,i)=>s.id===i && paths.has(s.path) && (!s.related || paths.has(s.related)) && Number.isInteger(s.start) && s.start>0 &&
      Number.isInteger(s.end) && s.end>=s.start && typeof s.label==='string' && s.label.length<=200) &&
    flow.edges.every(({from,to,branch},i)=>Number.isInteger(from)&&from>=0&&from<to&&to===i+1&&['','True','False'].includes(branch));
}
function validGraph(nodes,edges) {
  const paths=new Set(nodes);
  return edges.length<=400 && edges.every(e=>paths.has(e.from)&&Number.isInteger(e.start)&&e.start>0&&
    ['import','require','re-export','dynamic'].includes(e.type)&&
    (e.kind==='internal'?paths.has(e.to):!e.to&&['external','unresolved'].includes(e.kind)));
}
const descriptions={
  Client:'Displays pages and interface components.',API:'Registers request handlers or coordinates responses.',
  Authentication:'Handles identity or session checks.',Services:'Groups application logic.',
  Data:'Defines models or accesses storage.',Workers:'Runs background tasks.',
  Testing:'Checks application behavior.',Deployment:'Configures builds or containers.',
  Integrations:'Connects to external services.',Startup:'Potential application entry points.',
  Support:'Shared helpers and middleware.',Documentation:'Documents the project.'
};
function layer(path,imports) {
  const group=role(path);
  if(group==='Tests') return 'Testing';
  if(group==='Deployment'||group==='Documentation') return group;
  if(/(^|\/)auth|login|session/i.test(path)||imports.has('jsonwebtoken')) return 'Authentication';
  if(/worker|jobs?\//i.test(path)) return 'Workers';
  if(group==='Models'||['mongoose','pg','mysql2','mongodb'].some(x=>imports.has(x))) return 'Data';
  if(['Routes','Controllers'].includes(group)||imports.has('express')) return 'API';
  if(imports.has('@google/genai')||imports.has('openai')||/integrations?\//i.test(path)) return 'Integrations';
  if(['Components','Pages'].includes(group)||/^(frontend|client)\/|\.html$/i.test(path)||imports.has('react')) return 'Client';
  if(group==='Services') return 'Services';
  if(group==='Entry points') return 'Startup';
  if(['Utilities','Middleware'].includes(group)) return 'Support';
}

function architecture(files,observeNode) {
  const paths=new Set(files.map(f=>f.path));
  const startup=[], functions=[], exportsFound=[], symbols=[], edges=[], workflows=[], skipped=[], groups=new Map();
  let limited=false;
  for(const file of files) {
    const {path,content}=file;
    const imports=new Set(), bindings=new Map(), calls=[];
    if(/\.[cm]?[jt]sx?$/.test(path)) {
      try {
        const ast=parse(content,{sourceType:'unambiguous',plugins:[...(extname(path)==='.ts'?[]:['jsx']),'typescript'],createImportExpressions:true});
        const required=new WeakMap();
        const stack=[ast.program];
        while(stack.length) {
          const node=stack.pop();
          if(typeof observeNode==='function') observeNode(path,node);
          if(node.type==='VariableDeclarator' && node.init?.callee?.name==='require') {
            const names=node.id.type==='ObjectPattern'?node.id.properties.map(p=>p.value?.name):[node.id.name];
            required.set(node.init,names.filter(Boolean));
          }
          if(['ClassDeclaration','FunctionDeclaration','VariableDeclarator'].includes(node.type) && node.id?.name) {
            if(symbols.length<500 && node.id.name.length<=100 && !sensitive(node.id.name))
              symbols.push({path,name:node.id.name,start:node.loc.start.line});
            else limited=true;
          }
          const common=node.type==='AssignmentExpression' && /^(module\.exports|exports\.[\w$]+)$/.test(content.slice(node.left.start,node.left.end));
          if(common && ['ArrowFunctionExpression','FunctionExpression'].includes(node.right?.type) && functions.length<96 && role(path)!=='Tests'){
            const label=node.right.id?.name || node.left.property.name;
            const flow=trace(file,'Function · '+label,node.left,[node.right],bindings,true);
            if(flow && validFlow(flow,paths))functions.push({...flow,end:node.right.loc.end.line});
          }
          const fn=node.type==='FunctionDeclaration'?node:node.type==='VariableDeclarator'?node.init:null;
          if(node.id?.name && ['FunctionDeclaration','ArrowFunctionExpression','FunctionExpression'].includes(fn?.type)
            && functions.length<96 && !sensitive(node.id.name) && role(path)!=='Tests'){
            const flow=trace(file,'Function · '+node.id.name,node.id,[fn],bindings,true);
            if(flow && validFlow(flow,paths)) functions.push({...flow,end:fn.loc.end.line});
          }
          if(exportsFound.length<300 && (node.type.startsWith('Export') ||
            (node.type==='AssignmentExpression' && /^(?:module\.exports|exports\.)/.test(content.slice(node.left.start,node.left.end)))))
            {
              const name=node.right?.name||node.right?.id?.name||(common && /FunctionExpression$/.test(node.right.type)?node.left.property.name:null)||node.declaration?.id?.name||node.declaration?.name||node.declaration?.declarations?.[0]?.id?.name;
              exportsFound.push({path,start:node.loc.start.line,...(name && name.length<100 && !sensitive(name)?{name}:{})});
            }
          const call=node.type==='CallExpression';
          if(call && calls.length<1000) calls.push(node);
          const type=node.type==='ImportDeclaration'?'import':node.type==='ImportExpression'?'dynamic':
            call&&node.callee.name==='require'?'require':node.type.startsWith('Export')&&node.source?'re-export':null;
          if(type) {
            if(edges.length>=400){limited=true;break;}
            const literal=call?node.arguments[0]:node.source;
            const spec=literal?.type==='StringLiteral'?literal.value:null;
            const edge={from:path,type,start:node.loc.start.line,...resolve(path,spec,paths)};
            edges.push(edge);
            if(edge.kind==='external') imports.add(spec);
            for(const name of required.get(node)||[]) bindings.set(name,edge);
            for(const item of node.specifiers||[]) if(type==='import' && item.local) bindings.set(item.local.name,edge);
          }
          for(const value of Object.values(node).reverse()) {
            if(Array.isArray(value)) {
              for(let i=value.length-1;i>=0;i--) if(value[i]?.type) stack.push(value[i]);
            } else if(value?.type && typeof value.type==='string') stack.push(value);
          }
        }
        // Show observable top-level statements in likely entry files.
        if(role(path)==='Entry points' && startup.length<24){
          const steps=[];
          const ui=[...imports].some(n=>n==='react-dom'||n==='react-dom/client');
          for(const node of ast.program.body){
            if(steps.length===12) break;
            const call=node.expression;
            let label;
            if(node.type==='ImportDeclaration') {
              const dependency=node.source.value;
              if(sensitive(dependency)||dependency.length>100) continue;
              label='Load '+dependency;
            }
            else if(node.type==='VariableDeclaration') label='Initialize a module variable';
            else if(call?.type==='CallExpression'){
              const name=call.callee.name||call.callee.property?.name;
              label=name&&!sensitive(name)?'Call · '+name:'Call a function';
            } else if(node.type==='FunctionDeclaration'||node.type==='ExportNamedDeclaration') continue;
            else break;
            const render=ui && call?.callee?.property?.name==='render';
            if(render)label='Render the interface';
            const root=ui && node.declarations?.[0]?.init?.callee?.name==='createRoot';
            if(root)label='Create React root';
            steps.push({id:steps.length,label,path,start:node.loc.start.line,end:node.loc.end.line,
              why:render?'Ask React to display the component tree in the page.':root?'Choose the page element that will host the interface.':
                label.startsWith('Load ')?'Make this module available during startup.':'Run this top-level statement as the module loads.'});
            if(render){
              const jsx=call.arguments[0];
              const component=[jsx,...(jsx?.children||[])].map(c=>c?.openingElement?.name?.name).find(n=>bindings.get(n)?.to);
              if(component && steps.length<12)steps.push({id:steps.length,label:'Show '+component,path,start:jsx.loc.start.line,end:jsx.loc.end.line,
                related:bindings.get(component).to,why:'This imported component describes part of the initial screen. Follow its source to see the content.'});
            }
          }
          const flow={name:'Module startup',path,steps,end:steps.at(-1)?.end,
            edges:steps.slice(1).map((_,from)=>({from,to:from+1,branch:''}))};
          if(validFlow(flow,paths)) startup.push(flow);
        }
        for(const call of calls) {
          if(workflows.length>=24){limited=true;break;}
          const flow=route(call,file,bindings);
          if(flow && validFlow(flow,paths)) workflows.push({...flow,id:String(workflows.length)});
        }
      } catch {skipped.push(path);}
    }
    const name=layer(path,imports);
    if(name) groups.set(path,name);
  }
  const manifests=[];
  for(const file of files) {
    if(!/(^|\/)package\.json$/.test(file.path) || sensitive(file.content)) continue;
    try {
      const json=JSON.parse(file.content);
      const names=new Set(['dependencies','devDependencies','optionalDependencies','peerDependencies']
        .flatMap(field=>Object.keys(json[field]||{})));
      for(const name of names) {
        if(manifests.length>=300) {limited=true;break;}
        if(/^(?:@[\w.-]+\/)?[\w.-]{1,120}$/.test(name) && name.length<=180 && !sensitive(name))
          manifests.push({name,path:file.path});
      }
    } catch { /* Malformed manifests supply no package evidence. */ }
  }
  // Keep HTTP trace IDs stable. Prefer likely library entry files over utilities.
  functions.sort((a,b)=>Number(role(b.path)==='Entry points')-Number(role(a.path)==='Entry points'));
  functions.push(...startup);
  // Keep scarce trace slots for real entry points, including UI startup.
  const priority=flow=>flow.steps.some(s=>s.label==='Render the interface')?3:
    exportsFound.some(e=>e.path===flow.path && e.name && flow.name==='Function · '+e.name)?2:flow.name==='Module startup'?1:0;
  functions.sort((a,b)=>priority(b)-priority(a));
  if(functions.length && workflows.length>18 && workflows.some(w=>role(w.path)==='Tests')){
    const keep=workflows.filter(w=>role(w.path)!=='Tests');
    keep.push(...workflows.filter(w=>role(w.path)==='Tests').slice(0,Math.max(0,18-keep.length)));
    workflows.splice(0,workflows.length,...keep.map((w,i)=>({...w,id:String(i)})));
  }
  const slots=24-workflows.length;
  for(const flow of functions.slice(0,slots)) workflows.push({...flow,id:String(workflows.length)});
  if(functions.length>slots) limited=true;
  for(const flow of workflows) flow.test=role(flow.path)==='Tests';
  const nodes=[...paths];
  if(!validGraph(nodes,edges)) throw new Error('Invalid dependency data');
  const components=[...new Set(groups.values())].map(name=>({name,responsibility:descriptions[name],
    files:nodes.filter(p=>groups.get(p)===name),confidence:'inferred'}));
  const connections=[];
  for(const edge of edges) {
    const source=groups.get(edge.from),dest=groups.get(edge.to);
    if(source && dest && source!==dest && !connections.some(c=>c.source===source&&c.dest===dest))
      connections.push({source,dest,evidence:edge});
  }
  return {nodes,symbols,exportsFound,edges,components,connections,workflows,limited,skipped,manifests};
}
module.exports={resolve,architecture,validGraph,validFlow};
