const chat=require('../services/chatService');
module.exports=(router,route,owned)=>{
  const base='/:id/conversations', item=base+'/:conversationId';
  function handle(fn) {
    return route(async(req,user,id)=>fn(await owned(user,id),req.params.conversationId,{...req.body,allowGroq:req.get('X-Allow-Groq')==='true'}));
  }
  router.post('/:id/search',handle(async(repo,_,body)=>{
    chat.current(repo,body.snapshot);
    const diagnostics={};
    return {matches:await chat.search(repo,body,[],diagnostics),...diagnostics};
  }));
  router.get(base,handle(async repo=>({conversations:await chat.list(repo)})));
  router.post(base,handle((repo,_,body)=>chat.create(repo,body.snapshot)));
  router.get(item,handle(chat.detail));
  router.post(item+'/messages',handle(chat.submit));
  router.delete(item,handle(chat.remove));
};
