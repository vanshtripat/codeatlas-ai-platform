const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  user:mongoose.Types.ObjectId, repository:mongoose.Types.ObjectId, commit:String, version:Number,
  allowGroq:Boolean,provider:String,phase:String, kind:String, target:String, status:String, due:Date, attempts:Number, token:String,
  requested:Date, message:String, modelUsed:String, generated:Date, result:mongoose.Schema.Types.Mixed
},{timestamps:true});
schema.index({repository:1,user:1,commit:1,version:1,kind:1,target:1},{unique:true});
schema.index({status:1,due:1});
module.exports=mongoose.model('Explanation',schema);
module.exports.version=2;
