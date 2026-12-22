module.exports=()=>({summary:'Controlled review of route and reader',limitations:'Only selected files.',learningPoints:['Check input boundaries.'],
  findings:[{title:'Review the response contract',severity:'low',category:'Correctness',explanation:'The route uses read.',impact:'Changes can affect clients.',suggestion:'Test the returned shape.',suggestedCode:'',
    references:[{evidence:'E01',start:4,end:4},{evidence:'E02',start:1,end:1}]}]});
