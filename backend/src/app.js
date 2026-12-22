const express = require('express');
const cors = require('cors');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const reviewRoutes = require('./routes/reviewRoutes');

const app = express();

// Restrict CORS to the configured frontend origin(s).
// Set FRONTEND_URL in your .env file for production (supports comma-separated origins).
// Defaults to http://localhost:5173 for local development.
const rawFrontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
const allowedOrigins = rawFrontendUrl
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Allow-Groq', 'X-Account'],
  credentials: true
}));

app.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('Origin');
    if((origin||req.headers.cookie)&&!allowedOrigins.includes(origin))
      return res.status(403).json({message:'Invalid request origin.'});
  }
  next();
});

app.use(express.json({ limit: '320kb' }));

app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/repositories', require('./routes/repositoryRoutes'));

if(process.env.NODE_ENV==='production'){
  const dist=require('node:path').resolve(__dirname,'../../frontend/dist');
  app.use(require('express').static(dist));
  app.get(/^\/(?!api(?:\/|$)).*/,(_,res)=>res.sendFile(dist+'/index.html'));
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = [400, 413].includes(error.status) ? error.status : 500;
  res.status(status).json({ success: false, message: status === 500 ? 'Server error' : 'Invalid or oversized request' });
});

module.exports = app;

