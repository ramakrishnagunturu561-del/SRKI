import mongoose from 'mongoose';

const documentSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  documentType: { type: String, required: true },
  summary: { type: String },
  confidenceScore: { type: String },
  processingTime: { type: String },
  date: { type: String },
  due_date: { type: String },
  reminder_days: { type: Number, default: 7 },
  risks: { type: Array, default: [] },
  clauses: { type: Array, default: [] },

  // Unified Contract Intelligence fields (populated automatically when isContract === true)
  isContract: { type: Boolean, default: false },
  contractType: { type: String, default: '' },
  pageCount: { type: Number, default: 1 },
  extractionMethod: { type: String, default: '' },
  aiModelUsed: { type: String, default: '' },
  riskScore: { type: mongoose.Schema.Types.Mixed, default: null },
  contractClauses: { type: Array, default: [] },
  contractRisks: { type: Array, default: [] },
  missingClauses: { type: Array, default: [] },
  protectiveClauses: { type: Array, default: [] },
  pages: { type: Array, default: [] },

  createdAt: { type: Date, default: Date.now },
});

export const Document = mongoose.model('Document', documentSchema);
