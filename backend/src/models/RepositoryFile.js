const mongoose = require('mongoose');
const id = mongoose.Schema.Types.ObjectId;
const schema = new mongoose.Schema({
  user: { type: id, ref: 'User', required: true },
  repository: { type: id, ref: 'Repository', required: true },
  snapshot: String, commitSha: String, path: String, language: String, size: Number,
  blobSha: String, content: { type: String, select: false }, lineCount: Number,
  indexStatus: String, skipReason: String
});
schema.index({ user: 1, repository: 1, snapshot: 1, path: 1 }, { unique: true });
module.exports = mongoose.model('RepositoryFile', schema);
