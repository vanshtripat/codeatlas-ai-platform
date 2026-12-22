const mongoose=require('mongoose');
const id=mongoose.Schema.Types.ObjectId;
const reference={_id:false,path:String,start:Number,end:Number,evidence:String};
const turn=new mongoose.Schema({
  partial:Boolean,missing:[String],requestId:String,question:String,context:String,status:String,answer:String,inferred:Boolean,
  allowGroq:Boolean,provider:String,model:String,citations:[reference],matches:[reference],createdAt:{type:Date,default:Date.now}
},{_id:false});
const schema=new mongoose.Schema({
  user:{type:id,required:true},repository:{type:id,required:true},snapshot:String,commit:String,
  title:{type:String,default:'New conversation'},turns:[turn],due:Date,attempts:Number,token:String,active:String
},{timestamps:true});
schema.index({user:1,repository:1,updatedAt:-1});
schema.index({due:1},{sparse:true});
module.exports=mongoose.model('Conversation',schema);
