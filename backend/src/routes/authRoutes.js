const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');

const {protect,cookie,cookieOptions}=require('../middleware/authMiddleware');
const attempts=new Map();
router.use(['/login','/register'],(req,res,next)=>{
  const now=Date.now();
  for(const [ip,row] of attempts)if(row.until<=now)attempts.delete(ip);
  const row=attempts.get(req.ip)||{until:now+60000,n:0};
  if(++row.n>20||(!attempts.has(req.ip)&&attempts.size>=4096))
    return res.status(429).json({message:'Too many attempts. Try again in one minute.'});
  attempts.set(req.ip,row);
  next();
});
router.get('/session',(req,res,next)=>{
  if(!cookie(req))return res.json({user:null});
  protect(req,res,error=>error?next(error):res.json({user:req.account}));
});
router.post('/logout',(_,res)=>res.clearCookie('atlas',cookieOptions).json({success:true}));

// POST /api/auth/register
router.post('/register', authController.register);

// POST /api/auth/login
router.post('/login', authController.login);

module.exports = router;
