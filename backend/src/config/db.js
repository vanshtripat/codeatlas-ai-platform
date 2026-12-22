const mongoose = require('mongoose');
let memory;

async function close() {
  try {
    await mongoose.disconnect();
  } finally {
    await memory?.stop();
    memory = null;
  }
}

async function connectDB(config = process.env) {
  const temporary = ['development', 'test'].includes(config.NODE_ENV) && config.USE_MEMORY_DB === 'true';
  if (!temporary && !config.MONGODB_URI?.trim()) throw new Error('MONGODB_URI is required');
  if (!temporary && config.NODE_ENV === 'test') throw new Error('Tests require USE_MEMORY_DB=true');
  try {
    if (temporary) {
      const { MongoMemoryReplSet } = require('mongodb-memory-server');
      memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    }
    await mongoose.connect(memory ? memory.getUri() : config.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  } catch {
    await close();
    throw new Error('MongoDB connection failed. Check MONGODB_URI and network access.');
  }
}
connectDB.close = close;
module.exports = connectDB;
