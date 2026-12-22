const {fields}=require('../src/services/explanationContext');
module.exports=({sourceCode,explanation})=>{
  const type=Object.keys(fields).find(key=>explanation.systemInstruction.startsWith('Explain the '+key+' '));
  const [{evidence}]=JSON.parse(sourceCode);
  const ids=explanation.responseJsonSchema?.properties.sections.items.properties.references.items.type==='string';
  return {sections:fields[type].map((heading,i)=>({heading,text:i?'Unknown':'Fixture evidence for '+type,
    inferred:false,references:i?[]:[ids?evidence:{evidence,start:1,end:1,symbol:''}]}))};
};
