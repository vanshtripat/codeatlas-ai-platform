// Static source inventory. Repeated list items share a single definition.
const fs=require('node:fs');
const path=require('node:path');
const {parse}=require('@babel/parser');
const root=path.resolve(__dirname,'../../frontend/src');
const rows=['# Interactive control definitions','','Use with FINAL_MANUAL_TESTING.md. A row identifies a source definition, including controls shown conditionally. Dynamic text and repeated rows depend on the fixture. This list does not mark clicks as verified.','','| Source | Element | Label, action or destination |','|---|---|---|'];
for(const file of fs.readdirSync(root,{recursive:true}).filter(p=>p.endsWith('.jsx')).sort()){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  function walk(node){
    if(!node||typeof node!=='object')return;
    if(node.type==='JSXElement'){
      const opening=node.openingElement;
      const name=opening.name.name;
      const attrs=Object.fromEntries(opening.attributes.filter(a=>a.name&&a.value)
        .map(a=>[a.name.name,source.slice(a.value.start,a.value.end)]));
      if(['a','button','input','select','textarea','form','summary','Link','NavLink','SourceLink'].includes(name)||attrs.onClick||attrs.role==='"dialog"'){
        const body=node.children.map(n=>n.type==='JSXText'?n.value.trim():'').filter(Boolean).join(' ');
        const label=[attrs['aria-label']||attrs.placeholder||attrs.id||body,attrs.to||attrs.href||attrs.path||attrs.onClick||attrs.onSubmit||attrs.onChange]
          .filter(Boolean).join(' ').replace(/\s+/g,' ').replaceAll('|','/').replaceAll('<','&lt;').slice(0,110);
        rows.push('| '+file.replaceAll('\\','/')+' L'+node.loc.start.line+' | '+name+' | '+label+' |');
      }
    }
    for(const [key,value] of Object.entries(node))if(key!=='loc')walk(value);
  }
  walk(parse(source,{sourceType:'module',plugins:['jsx']}).program);
}
fs.writeFileSync(path.resolve(root,'../../CONTROL_INVENTORY.md'),rows.join('\n')+'\n');
console.log(rows.length-6,'control definitions');
