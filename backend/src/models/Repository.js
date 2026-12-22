const mongoose = require('mongoose');
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  user: { type: id, ref: 'User', required: true }, slot: Number,
  upload: Boolean, owner: String, name: String, fullName: String, githubUrl: String, description: String,
  topics: [String], homepage: String, defaultBranch: String, activeCommitSha: String, snapshot: String,
  fileCount: Number, indexedFileCount: Number, skippedFileCount: Number, totalIndexedBytes: Number,
  coverage: String, truncated: Boolean, lastImportedAt: Date,
  job: { type: id, ref: 'RepositoryJob' }
}, { timestamps: true });
schema.index({ user: 1, fullName: 1 }, { unique: true });
schema.index({ user: 1, slot: 1 }, { unique: true });
module.exports = mongoose.model('Repository', schema);
