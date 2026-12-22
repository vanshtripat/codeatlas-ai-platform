const mongoose = require('mongoose');
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  user: { type: id, ref: 'User', required: true },
  repository: { type: id, ref: 'Repository', required: true },
  status: { type: String, default: 'queued', enum: ['queued','processing','retry_pending','failed','completed','cancelled'] },
  active: { type: Boolean, default: true }, slot: Number, jobType: String,
  currentStage: { type: String, default: 'Waiting to import' },
  processed: Number, total: Number, attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 3 }, nextRetryAt: Date,
  leaseExpiresAt: Date, claimToken: String, safeError: String, completedAt: Date
}, { timestamps: true });
const activeOnly = { unique: true, partialFilterExpression: { active: true } };
schema.index({ user: 1, slot: 1 }, activeOnly);
schema.index({ repository: 1 }, activeOnly);
schema.index({ active: 1, status: 1, nextRetryAt: 1, leaseExpiresAt: 1 });
module.exports = mongoose.model('RepositoryJob', schema);
