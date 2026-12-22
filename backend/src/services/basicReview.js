const {parse}=require('@babel/parser');

// Walk the syntax tree only. Never load or run the submitted program.
function basicReview({sourceCode,language}) {
  const lines=sourceCode.split(/\r\n?|\n/);
  const issues=[];
  const facts=lines.length+' lines, '+lines.filter(l=>l.trim()).length+' nonblank.';
  const result={provider:'local',summary:facts,strengths:[],issues,learningPoints:[]};
  if(!['javascript','typescript'].includes(language)){
    result.summary+=' Only source structure was checked. Syntax and behavior for this language need manual review.';
    return result;
  }
  function add(node,title,explanation,whyItMatters,suggestion,suggestedCode='',category='code_quality',severity='low'){
    if(issues.length>=20) return;
    issues.push({title,category,severity,lineStart:node.loc.start.line,lineEnd:node.loc.end.line,
      explanation,whyItMatters,suggestion,suggestedCode});
  }
  let program;
  try {
    program=parse(sourceCode,{sourceType:'unambiguous',plugins:language==='typescript'?['typescript']:['jsx']}).program;
  } catch(error) {
    result.summary+=' The parser could not read the entire submission. Check the syntax and selected language.';
    const line=error.loc?.line;
    if(line && line<=lines.length) add({loc:{start:{line},end:{line}}},'Possible syntax error',
      'Parsing stopped near column '+(error.loc.column+1)+'.','Later statements could not be checked.',
      'Check the surrounding brackets, punctuation and language settings.','','bug','high');
    return result;
  }
  const stack=[program],names=new Map(),locals=[],loops=[],accesses=[];
  let functions=0;
  while(stack.length){
    const node=stack.pop();
    if(node.type==='Identifier') names.set(node.name,(names.get(node.name)||0)+1);
    if(node.type==='BlockStatement'){
      for(const statement of node.body) if(statement.type==='VariableDeclaration')
        for(const decl of statement.declarations) if(decl.id.type==='Identifier') locals.push(decl.id);
    }
    if(node.type==='MemberExpression'&&node.computed&&node.object.name&&node.property.name)
      accesses.push(node);
    if(node.type==='ForStatement' && node.test?.operator==='<=' && node.test.right?.property?.name==='length') loops.push(node);
    if(node.type==='CatchClause' && !node.body.body.length)
      add(node,'Empty catch block','An error is caught without handling it.','Failures may go unnoticed.',
        'Handle the error or document why ignoring it is safe.','','maintainability','medium');
    if(node.type==='CallExpression' && node.callee.object?.name==='console' && ['log','debug'].includes(node.callee.property?.name))
      add(node,'Possible debug logging','A console call remains in the code.','Debug output can distract from important messages.',
        'Check that the output is intentional and contains no private data.');
    if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression','ClassMethod','ObjectMethod'].includes(node.type)){
      functions++;
      if(node.loc.end.line-node.loc.start.line>=80)
        add(node,'Long function','This function spans more than 80 lines.','Several tasks may be difficult to test together.',
          'Consider extracting a small helper for one distinct task.');
    }
    for(const child of Object.values(node)){
      if(Array.isArray(child)){for(const item of child) if(item?.type) stack.push(item);}
      else if(child?.type) stack.push(child);
    }
  }
  for(const {test,body} of loops){
    const index=test.left.name,collection=test.right.object?.name;
    if(!index||!collection||test.right.computed) continue;
    const access=collection+'['+index+']';
    if(!accesses.some(node=>node.start>=body.start&&node.end<=body.end&&
      node.object.name===collection&&node.property.name===index)) continue;
    const fix=sourceCode.slice(test.start,test.end).replace('<=','<');
    issues.unshift({title:'Possible off-by-one loop boundary',category:'bug',severity:'high',
      lineStart:test.loc.start.line,lineEnd:test.loc.end.line,
      explanation:'The <= comparison allows '+index+' to equal '+collection+'.length. The last array index is length minus one.',
      whyItMatters:access+' can be undefined. Reading a property from it can throw an error.',
      suggestion:'Stop before the length. Test an empty array and a single item. Check that the input is an array before indexing it.',
      suggestedCode:fix});
    result.learningPoints=['An array with n items has indices from 0 through n − 1.'];
    if(issues.length>20) issues.pop();
  }
  for(const id of locals) if(names.get(id.name)===1)
    add(id,'Possibly unused local variable',id.name+' appears only in its declaration.',
      'Unused names can make the logic harder to follow.','Check for side effects before removing the declaration.');
  result.summary+=' Parsed '+functions+' function(s). These limited syntax checks cover all focus areas. They cannot prove correctness, performance or security.';
  return result;
}
module.exports=basicReview;
