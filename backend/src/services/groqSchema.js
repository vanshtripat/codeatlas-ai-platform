const str={type:'string'}, int={type:'integer'};
const list=items=>({type:'array',items});
const object=properties=>({type:'object',properties});
const severity=['critical','high','medium','low','info'];
const review=object({
  overallScore:int,summary:str,strengths:list(str),learningPoints:list(str),
  issues:list(object({
    title:str,category:{...str,enum:['bug','security','performance','code_quality','style','maintainability']},
    severity:{...str,enum:severity},lineStart:int,lineEnd:int,explanation:str,
    whyItMatters:str,suggestion:str,suggestedCode:str
  }))
});

// Rebuild only the subset used by CodeAtlas. Every field is non-nullable.
// Absent code suggestions use the existing string representation "".
function strictSchema(rule,ids,headings,key) {
  const {type}=rule;
  if(type==='object'){
    const properties={};
    for(const [name,child] of Object.entries(rule.properties))
      properties[name]=strictSchema(child,ids,headings,name);
    return {type,properties,required:Object.keys(properties),additionalProperties:false};
  }
  if(type==='array') return {type,items:strictSchema(rule.items,ids,headings,key)};
  const values=key==='heading'?headings:key==='severity'?severity:
    ['evidence','evidenceIds'].includes(key)?ids:rule.enum;
  return values?.length?{type,enum:values}:{type};
}

const supportsStrict=model=>['openai/gpt-oss-120b','openai/gpt-oss-20b'].includes(model);
function format(model,explanation,sourceCode,headings) {
  if(!supportsStrict(model)) return {type:'json_object'};
  let ids=[];
  if(explanation){
    const context=JSON.parse(sourceCode);
    ids=(Array.isArray(context)?context:context.evidence).map(item=>item.evidence);
  }
  const schema=strictSchema(explanation?explanation.responseJsonSchema:review,ids,headings);
  return {type:'json_schema',json_schema:{name:'codeatlas',strict:true,schema}};
}

// Report only schema-owned names and array indexes, never provider values or keys.
function check(value,rule,field='result'){
  function reject(reason,path=field){
    throw Object.assign(new Error('Invalid structured response'),{
      invalid:true,isRetryable:true,isFallbackEligible:true,reason,field:path
    });
  }
  if(rule.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value)) reject('INVALID_STRUCTURE');
    for(const name of rule.required){
      const path=field+'.'+name;
      if(!Object.hasOwn(value,name)) reject('MISSING_FIELD',path);
      check(value[name],rule.properties[name],path);
    }
    if(Object.keys(value).length!==rule.required.length) reject('UNEXPECTED_FIELD');
  } else if(rule.type==='array'){
    if(!Array.isArray(value)) reject('INVALID_STRUCTURE');
    value.forEach((item,i)=>check(item,rule.items,field+'['+i+']'));
  } else {
    if(rule.type==='integer'?!Number.isSafeInteger(value):typeof value!==rule.type) reject('INVALID_FIELD_TYPE');
    if(rule.enum&&!rule.enum.includes(value)){
      if(field.endsWith('.heading')) reject('INVALID_SECTION_HEADING');
      if(field.endsWith('.evidence')||field.includes('.evidenceIds[')||field.includes('.references[')) reject('INVALID_EVIDENCE_ID');
      reject('INVALID_ENUM');
    }
  }
}

function verify(value,schema,sourceCode){
  check(value,schema);
  // Reject invalid locations before the legacy single-file normalizer clamps them.
  if(schema.properties.issues){
    const count=sourceCode.split('\n').length;
    value.issues.forEach(({lineStart,lineEnd},i)=>{
      if(lineStart<1||lineEnd<lineStart||lineEnd>count)
        throw Object.assign(new Error('Invalid review location'),{
          invalid:true,isRetryable:true,reason:'INVALID_CITATION_RANGE',field:'result.issues['+i+'].lineStart/lineEnd'
        });
    });
  }
}
module.exports={format,verify,supportsStrict};
