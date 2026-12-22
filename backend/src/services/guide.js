const {basename,dirname,join}=require('node:path').posix;
const {sensitive}=require('./githubService');
const {role}=require('./intelligence');

const purposes={
  Redux:'Stores shared state and applies changes through reducers.',
  'React Redux':'Connects React components to a shared Redux store.',
  JavaScript:'Runs application logic in browsers or on a server.',TypeScript:'Adds type checks to JavaScript.',
  Python:'Runs scripts and application logic.',Java:'Runs application code on the Java virtual machine.',
  React:'Builds the interface from reusable components.',Vite:'Runs a development server and builds the site.',
  'Next.js':'Adds routing and server rendering to React.', 'Node.js':'Runs JavaScript outside the browser.',
  Express:'Routes web requests to the right handler.', 'Tailwind CSS':'Styles pages with utility classes.',
  MongoDB:'Stores records as documents.',Mongoose:'Defines and checks MongoDB records in JavaScript.',
  PostgreSQL:'Stores related records in SQL tables.',MySQL:'Stores and queries structured data in tables.',
  'Spring Boot':'Configures and starts Java services.',Django:'Provides routing, data models and web views in Python.',
  Flask:'Maps web requests to Python functions.',FastAPI:'Builds Python APIs with input validation.',
  Docker:'Packages a program and its environment in a container.',Redis:'Keeps frequently accessed data in memory.',
  'GitHub Actions':'Automates tasks from workflow files.',npm:'Installs and manages JavaScript packages.',
  HTML:'Defines the structure of a page.',CSS:'Controls page layout and appearance.',Go:'Compiles application code to a native program.',
  Rust:'Builds native programs with memory safety checks.',JWT:'Represents signed claims such as a user identity.',
  bcrypt:'Hashes passwords for verification.',Axios:'Sends HTTP requests.',Jest:'Checks code with automated tests.'
};
const reasons={
  Documentation:'Read the project guide for its purpose and usage.',
  Manifest:'Check the packages and tools the project lists.',
  'Entry points':'Look for the first code that loads or starts the project.',
  Routes:'See which requests the application accepts.',Controllers:'Follow how requests become responses.',
  Components:'See how the interface is assembled.',Services:'Follow the operations behind a request.',
  Models:'Check the shape of stored records.',Middleware:'See what happens before a request reaches its handler.',
  Tests:'Compare the examples with their expected results.',Configuration:'Check the settings that affect the project.',
  Deployment:'Check how builds and automation are configured.',Utilities:'Inspect shared operations used elsewhere.'
};
function plain(text){
  return text.replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g,'')
    .replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g,'$1')
    .replace(/<[^>]*>|[*~\x60]/g,'').replace(/\s+/g,' ').trim();
}
function documentation(file){
  const features=[],commands=[],paragraphs=[];
  let section='',code=false,block='',comment=false;
  function flush(){
    const text=plain(block);
    if(text.length>=30 && !/pull requests|originally created for|please submit|contributing/i.test(text) && !/https?:|^\[|^!\[|^(?:npm|pip|yarn|pnpm) |ignore (?:all|previous)|system prompt/i.test(text) && !sensitive(text))
      paragraphs.push(text.slice(0,600));
    block='';
  }
  for(const raw of (file?.content||'').slice(0,48000).split(/\r?\n/)){
    const line=raw.trim();
    if(!code&&!comment&&!section&&/^>\s*#{1,6}\s+/.test(line)){
      flush();
      block=line.replace(/^>\s*#{1,6}\s+/,'');
      flush();
      continue;
    }
    if(line.includes('<!--'))comment=true;
    if(comment){if(line.includes('-->'))comment=false;continue;}
    if(/^(\x60{3}|~~~)/.test(line)){flush();code=!code;continue;}
    if(code){
      const command=line.replace(/^\$\s+/,'');
      if(/^(?:(?:npm|pnpm|yarn|bun) (?:install|ci|start|dev|run [\w:-]+|(?:install|add) (?:@[\w-]+\/)?[\w.-]+)|pip(?:3)? install -r requirements\.txt|go run \.|cargo run|docker compose up)$/.test(command))
        commands.push(command);
      continue;
    }
    if(/^#+ /.test(line)){
      flush();
      const title=plain(line.replace(/^#+ /,''));
      if(/^## /.test(line))section=title.toLowerCase();
      else if(/^# /.test(line))section='';
      if(/^### /.test(line) && /^(usage|features|examples|capabilities)/.test(section) && title.length<=110)
        features.push(title);
    } else if(/^[-*+] /.test(line)){
      flush();
      const command=line.match(/^[-*+] \x60((?:npm|pnpm|yarn) (?:install|ci|start|dev|run [\w:-]+))\x60/);
      if(command&&/getting started|setup|installation/i.test(section))commands.push(command[1]);
      if(/^(?:key |main )?(features|capabilities|highlights)/.test(section))features.push(plain(line.slice(2)).slice(0,150));
    } else if(!line || /^[>|!<[]/.test(line) || line.length>1200)flush();
    else if(!section || /^(about|overview|introduction|what |description)/.test(section))block+=' '+line;
  }
  flush();
  return {text:paragraphs[0],features:[...new Set(features)].filter(Boolean).slice(0,8),commands};
}
function flowTitle(flow){
  const name=flow.name;
  if(flow.steps.some(s=>s.label==='Render the interface'))return 'Display the first screen';
  if(name==='Module startup')return 'Application startup';
  if(name.startsWith('Function'))return 'Run '+name.split(' · ')[1].replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase();
  const [method,path]=name.split(' ');
  if(method==='POST' && /\/(login|sign-?in)\/?$/i.test(path))return 'User login';
  if(method==='POST' && /\/(register|sign-?up)\/?$/i.test(path))return 'User registration';
  return ({GET:'Read',POST:'Submit to',PUT:'Replace',PATCH:'Update',DELETE:'Delete'})[method]+' '+(path==='/'?'home page':path.replaceAll('/',' ').trim());
}
function score(flow){
  return (flow.test?-100:0)+(flow.title==='Display the first screen'?40:flow.exported?30:
    /^(GET|POST|PATCH|DELETE|PUT) /.test(flow.name)?35:0)+flow.steps.length;
}

function guide(files,repo,info,graph){
  const paths=new Set(graph.nodes);
  const shortFirst=(a,b)=>a.path.length-b.path.length;
  const doc=files.filter(f=>/(^|\/)readme(?:\.(?:md|mdx|txt|rst))?$/i.test(f.path)).sort(shortFirst)[0];
  const docs=documentation(doc);
  const setup=[],entries=[],env=new Set(),scripts=[];
  const manifest=files.filter(f=>basename(f.path)==='package.json').sort(shortFirst);
  let description='';
  for(const file of manifest){
    try{
      const pkg=JSON.parse(file.content);
      const main=typeof pkg.main==='string' && join(dirname(file.path),pkg.main);
      const entry=main && [main,main+'.js',join(main,'index.js')].find(p=>paths.has(p));
      if(entry)entries.push(entry);
      if(file===manifest[0] && typeof pkg.description==='string')description=plain(pkg.description).slice(0,400);
      const manager=['pnpm','bun','yarn','npm'].find(x=>pkg.packageManager?.startsWith?.(x+'@'))||'npm';
      const names=Object.keys(pkg.scripts||{}).filter(n=>/^[a-zA-Z][\w:-]{0,42}$/.test(n));
      scripts.push(...names.slice(0,20));
      for(const n of ['start','dev','serve','preview','build'])
        if(names.includes(n))setup.push({command:manager+' run '+n,path:file.path});
    }catch{ /* A malformed file gives no setup evidence. */ }
  }
  for(const command of [...docs.commands].reverse()){
    if(/ run /.test(command)&&!scripts.includes(command.split(' ').at(-1)))continue;
    if(/^(npm|pnpm|bun|yarn) (dev|start)$/.test(command)&&!scripts.includes(command.split(' ')[1]))continue;
    const equivalent=command.replace(/^(npm|pnpm|bun|yarn) (dev|start)$/,'$1 run $2');
    if(!setup.some(s=>s.command===equivalent))setup.unshift({command,path:doc.path});
  }
  for(const file of files){
    if(!/\.(?:[cm]?[jt]sx?|py)$/.test(file.path))continue;
    for(const m of file.content.matchAll(/\b(?:(?:process|import\.meta)\.env\.|os\.getenv\(["']|os\.environ\[["'])([A-Z_][A-Z_0-9]{0,63})\b/g)){
      if(env.size>=24)break;
      env.add(m[1]);
    }
  }
  const tech=new Map();
  for(const item of [...info.structure.filter(f=>f.language).map(f=>({name:f.language,path:f.path,method:'Source file'})),...info.technologies]){
    const old=tech.get(item.name);
    const evidence={...item,purpose:purposes[item.name]||(item.category?'Listed under '+item.category.toLowerCase()+'.':'Language used in the indexed source.')};
    if(item.method==='Source import' && role(item.path)==='Tests')evidence.method='Test import';
    if(!old)tech.set(item.name,evidence);
    else if(item.method==='Source import' || (item.method==='Source file' && role(old.path)==='Tests')){
      if(old.method==='Source import')continue;
      tech.set(item.name,{...evidence,declared:old.declared||(old.method==='Declared dependency'?old.path:undefined)});
    }
  }
  for(const flow of graph.workflows){
    flow.title=flowTitle(flow);
    flow.exported=graph.exportsFound.some(e=>e.path===flow.path && e.name && flow.name==='Function · '+e.name);
    flow.score=score(flow);
  }
  const flows=graph.workflows.filter(w=>!w.test).sort((a,b)=>b.score-a.score);
  const routes=flows.filter(f=>/^[A-Z]+ \//.test(f.name));
  const ui=flows.find(f=>f.title==='Display the first screen');
  const library=!ui && !routes.length && (entries[0]||flows.find(f=>f.exported)?.path);
  const primary=flows[0];
  const exported=graph.exportsFound.find(e=>e.path===library && e.name);
  const main=ui?.path||library||primary?.path;
  const features=docs.features.slice();
  if(features.length<3)features.push(...routes.map(r=>r.title));
  if(!features.length)features.push(...flows.filter(f=>f.exported||f===ui).map(f=>f.title));
  const facts=[];
  const purpose=docs.text||plain(repo.description||'')||description;
  if(purpose)facts.push(purpose);
  if(/\bCORS\b/.test(purpose) && /browser|origin|header/i.test(purpose))
    facts.push('CORS means Cross-Origin Resource Sharing. An origin is the combination of a site’s protocol, host and port.');
  if(/\bmiddleware\b/i.test(purpose))facts.push('Middleware is code that runs between an incoming request and the final response.');
  if(library && exported)facts.push('The library exposes '+exported.name+' for other code to use.');
  else if(ui)facts.push('The startup code uses React to display the interface.');
  else if(routes.length)facts.push('The indexed code defines '+routes.length+' web route'+(routes.length===1?'':'s')+', including '+routes[0].name+'.');
  if(tech.has('Redux'))facts.push('Redux is present for shared state. Look for the store and reducers to follow changes across screens.');
  if(routes.length>1)facts.push('Examples of registered routes include '+[...new Set(routes.map(r=>r.name))].slice(0,4).join(', ')+'.');
  if(!purpose)facts.push('The indexed documentation does not establish who the project is for.');
  const operations=[];
  if(library)operations.push({text:'Another program can load the library through its entry file.',path:library});
  if(primary){
    for(const s of primary.steps){
      const branch=primary.edges.find(e=>e.to===s.id)?.branch;
      if(branch)break;
      if(s.label.startsWith('Load ') && operations.length)continue;
      if(s.label.startsWith('Prepare ') && s.why.startsWith('Use null '))continue;
      const text=s.id===0 && primary.name.startsWith('Function')?'Calling '+primary.name.split(' · ')[1]+' starts this function.':
        s.id===0 && routes.includes(primary)?'A '+primary.name+' request reaches the matching route.':s.why;
      operations.push({text,path:s.path,start:s.start});
    }
    if(primary.steps.some(s=>s.label==='Condition')){
      const options=primary.edges.filter(e=>e.branch).map(e=>primary.steps[e.to]);
      for(const s of options){
        const branch=primary.edges.find(e=>e.to===s.id).branch;
        operations.push({text:(branch==='True'?'If true, ':'If false, ')+s.why[0].toLowerCase()+s.why.slice(1),path:s.path,start:s.start});
      }
      const returned=primary.steps.find(s=>s.label==='Return a function');
      if(returned)operations.push({text:returned.why,path:returned.path,start:returned.start});
    }
  }
  const rank=f=>f.path===doc?.path?0:f.group==='Manifest'?1:f.path===main?2:role(f.path)==='Tests'?5:
    routes.some(r=>r.path===f.path)?3:graph.edges.some(e=>e.to===f.path)?4:f.group==='Entry points'?5:reasons[f.group]?6:10;
  const important=info.structure.filter(f=>f.available).sort((a,b)=>rank(a)-rank(b)||shortFirst(a,b));
  const chosen=[...important.filter((f,i)=>f.path===main || important.findIndex(x=>x.group===f.group)===i),...important];
  const reading=[...new Set(chosen)].slice(0,7).map(f=>({
    path:f.path,reason:f.path===library?'Find the public export'+(exported?' '+exported.name:'')+' and follow its implementation.':
      f.path===ui?.path?'See how React attaches the interface to the page.':reasons[f.group]||'Check this source for implementation details.'
  }));
  return {doc:doc?.path,facts,features:[...new Set(features)].slice(0,8),operations:operations.slice(0,8),
    technologies:[...tech.values()],reading,setup:setup.slice(0,10),scripts:[...new Set(scripts)].slice(0,20),env:[...env],
    tools:[...tech.values()].filter(t=>['Runtime','Package manager','Build'].includes(t.category)).map(t=>t.name),
    simple:simpleGraph(info,graph,library,ui,exported)};
}

function simpleGraph(info,graph,library,ui,exported){
  const nodes=new Map(),groups=new Map(),links=[];
  function add(name,path,purpose){
    if(!nodes.has(name))nodes.set(name,{name,purpose,files:[]});
    const files=nodes.get(name).files;
    if(!files.includes(path))files.push(path);
  }
  function link(from,to,verb,path,start,inferred=false){
    if(from && to && from!==to && !links.some(l=>l.from===from && l.to===to))
      links.push({from,to,verb,path,start,inferred});
  }
  if(library && exported){
    add('Library interface',library,'Other code can access '+exported.name+' through this export.');
    link('Library interface','Core logic','exposes',library,exported.start,true);
  }
  for(const f of info.structure){
    const p=f.path;
    if(['Tests','Documentation','Deployment','Manifest','Configuration'].includes(f.group))continue;
    const layer=graph.components.find(c=>c.files.includes(p));
    let name=layer?.name, purpose=layer?.responsibility;
    if(p===library){name='Core logic';purpose='Contains the implementation behind the library entry point.';}
    else if(p===ui?.path){name='UI startup';purpose='Connects the initial React component to the web page.';}
    else if(f.group==='Middleware'){name='Middleware';purpose='Can check or transform requests before a route responds.';}
    else if(name==='Client'||(ui && /\.(jsx|tsx)$/.test(p))){
      name=f.group==='Pages'||f.group==='Entry points'?'Pages':'Components';
      purpose=name==='Pages'?'Organizes a screen from smaller views.':'Provides parts of the interface that can be drawn together.';
    } else if(name==='API' && f.group==='Entry points' && graph.edges.some(e=>e.from===p && e.to && role(e.to)==='Routes')){
      name='Server startup';purpose='Loads route definitions into the server module.';
    } else if(!name && f.language){name='Core logic';purpose='Contains source outside the other identified groups.';}
    if(!name)continue;
    groups.set(p,name);
    add(name,p,purpose);
  }
  for(const e of graph.edges){
    const from=groups.get(e.from);
    if(!from)continue;
    if(e.kind==='internal')link(from,groups.get(e.to),'imports',e.from,e.start);
    if(e.kind==='external'){
      add('External packages',e.from,'Imported modules outside this project. Check which packages are listed in the manifest.');
      const item=nodes.get('External packages');
      item.packages=[...new Set([...(item.packages||[]),e.specifier])].slice(0,12);
      link(from,'External packages','imports',e.from,e.start);
    }
  }
  for(const f of info.structure){
    if(['Manifest','Configuration','Deployment'].includes(f.group))
      add('Configuration',f.path,'Lists project settings, dependencies or build instructions.');
    if(f.group==='Tests')add('Tests',f.path,'Shows examples of expected behavior.');
    if(f.group==='Documentation')add('Documentation',f.path,'Describes the project in writing.');
  }
  const connected=name=>links.some(l=>l.from===name||l.to===name);
  const selected=[...nodes.values()].filter(n=>n.name!=='Documentation'||nodes.size===1)
    .sort((a,b)=>Number(connected(b.name))-Number(connected(a.name))).slice(0,10);
  for(const n of selected)n.tech=[...new Set(info.technologies.filter(t=>n.files.includes(t.path)).map(t=>t.name))];
  const shown=links.filter(l=>[l.from,l.to].every(name=>selected.some(n=>n.name===name)));
  return {nodes:selected,links:shown,unresolved:graph.edges.filter(e=>e.kind==='unresolved').length};
}
module.exports=guide;
