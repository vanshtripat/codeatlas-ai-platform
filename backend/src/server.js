const dotenv = require('dotenv');
const path = require('path');

// Support .env in backend/ directory or root directory
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env') });

const app = require('./app');
const repositories = require('./services/repositoryService');
const connectDB = require('./config/db');
const { startRecoveryWorker, stopRecoveryWorker } = require('./services/recoveryWorker');

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || '0.0.0.0';

const startServer = async () => {
  try {
    const secret = process.env.JWT_SECRET?.trim();
    if (!secret || (process.env.NODE_ENV === 'production' && secret.length < 32)) {
      throw new Error('JWT_SECRET is required (at least 32 characters in production)');
    }
    if(process.env.NODE_ENV==='production') {
      const origins=process.env.FRONTEND_URL?.split(',').map(v=>v.trim());
      if(!origins?.length || origins.some(value=>{
        const url=new URL(value);
        return url.protocol!=='https:'||url.origin!==value.replace(/\/+$/,'');
      })) throw new Error('FRONTEND_URL must contain valid origins.');
    }
    await connectDB();
    // Start background recovery worker for retry_pending jobs (recovers jobs on restart)
    await repositories.initialize();
    await startRecoveryWorker();
    const stopAnalysis = require("./services/explanationService").start();
    const stopImports = repositories.startWorker();

    const server = app.listen(PORT, HOST, () => {
      console.log(`Backend server running on http://${HOST}:${PORT}`);
    });

    const gracefulShutdown = () => {
      const workers=Promise.all([stopImports(),stopRecoveryWorker(),stopAnalysis()]);
      server.close(async () => {
        await workers;
        await connectDB.close();
      });
    };

    process.on('SIGTERM', gracefulShutdown);
    process.on('SIGINT', gracefulShutdown);
  } catch (error) {
    console.error('Failed to start server:', /^(FRONTEND_URL |JWT_SECRET |MONGODB_URI |MongoDB connection failed)/.test(error.message) ? error.message : 'Check service configuration');
    await connectDB.close();
    process.exitCode = 1;
  }
};

startServer();
