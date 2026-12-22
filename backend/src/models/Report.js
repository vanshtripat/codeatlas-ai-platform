const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  user:mongoose.Types.ObjectId,repository:mongoose.Types.ObjectId,snapshot:String,commit:String,
  coverage:String,indexed:Number,total:Number,paths:[String],focus:String,signature:String,
  status:String,due:Date,attempts:Number,token:String,allowGroq:Boolean,phase:String,
  provider:String,model:String,result:mongoose.Schema.Types.Mixed
},{timestamps:true});
schema.index({user:1,repository:1,signature:1},{unique:true});
schema.index({due:1},{sparse:true});
module.exports=mongoose.model('Report',schema);
