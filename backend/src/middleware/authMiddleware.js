const {verifyToken}=require('../utils/jwt');
const User=require('../models/User');
const cookieOptions={path:'/api',httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production'};
function cookie(req){
  return req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('atlas='))?.slice(6);
}
async function protect(req,res,next){
  const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const denied=()=>{
    if(!bearer)res.clearCookie('atlas',cookieOptions);
    return res.status(401).json({success:false,message:'Session expired. Sign in again.'});
  };
  let decoded;
  try {decoded=verifyToken(bearer||cookie(req));}catch{return denied()}
  if(!/^[a-f0-9]{24}$/i.test(decoded?.userId))return denied();
  try{
    const user=await User.findById(decoded.userId).select('name email').lean();
    if(!user)return denied();
    if(req.get('X-Account')&&req.get('X-Account')!==decoded.userId)
      return res.status(401).json({message:'Account changed. Reload to continue.'});
    req.userId=decoded.userId;
    req.account={id:req.userId,name:user.name,email:user.email};
    next();
  }catch(e){next(e)}
}
module.exports={protect,cookie,cookieOptions};
