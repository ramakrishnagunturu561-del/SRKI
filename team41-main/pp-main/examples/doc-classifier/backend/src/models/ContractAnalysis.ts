import mongoose from 'mongoose';

const clauseSchema = new mongoose.Schema({
  clauseName: { type: String, required: true },
  originalText: { type: String, required: true },
  pageNumber: { type: Number, default: 1 },
  sectionNumber: { type: String, default: '' },
  explanation: { type: String, default: '' },
  potentialImpact: { type: String, default: '' },
  riskLevel: {
    type: String,
    enum: ['CRITICAL RISK', 'HIGH RISK', 'MEDIUM RISK', 'LOW RISK', 'NO IDENTIFIED RISK'],
    default: 'NO IDENTIFIED RISK',
  },
  reason: { type: String, default: '' },
  recommendedAction: { type: String, default: '' },
}, { _id: false });

const riskFindingSchema = new mongoose.Schema({
  title: { type: String, required: true },
  originalStatement: { type: String, required: true },
  severity: {
    type: String,
    enum: ['CRITICAL RISK', 'HIGH RISK', 'MEDIUM RISK', 'LOW RISK', 'NO IDENTIFIED RISK'],
    required: true,
  },
  explanation: { type: String, required: true },
  potentialImpact: { type: String, default: '' },
  suggestedImprovement: { type: String, default: '' },
  pageNumber: { type: Number, default: 1 },
  clauseReference: { type: String, default: '' },
}, { _id: false });

const missingClauseSchema = new mongoose.Schema({
  clauseName: { type: String, required: true },
  status: {
    type: String,
    enum: ['MISSING', 'UNCLEAR', 'NOT_NECESSARY'],
    required: true,
  },
  importance: {
    type: String,
    enum: ['ESSENTIAL', 'RECOMMENDED', 'OPTIONAL'],
    default: 'RECOMMENDED',
  },
  explanation: { type: String, required: true },
  recommendedAddition: { type: String, default: '' },
}, { _id: false });

const pageSchema = new mongoose.Schema({
  pageNumber: { type: Number, required: true },
  text: { type: String, required: true },
}, { _id: false });

const contractAnalysisSchema = new mongoose.Schema({
  owner: { type: String, required: true, index: true },
  title: { type: String, required: true },
  originalFilename: { type: String, required: true },
  storedFilename: { type: String, required: true },
  fileExtension: { type: String, default: '' },
  fileSizeBytes: { type: Number, default: 0 },
  isContract: { type: Boolean, default: true },
  contractType: { type: String, default: 'General Legal Agreement' },
  classificationConfidence: { type: Number, default: 0 },
  classificationReason: { type: String, default: '' },
  executiveSummary: { type: String, default: '' },
  pageCount: { type: Number, default: 1 },
  extractionMethod: { type: String, default: 'unknown' },
  aiModelUsed: { type: String, default: 'unknown' },
  processingTimeSec: { type: Number, default: 0 },
  pages: { type: [pageSchema], default: [] },
  clauses: { type: [clauseSchema], default: [] },
  risks: { type: [riskFindingSchema], default: [] },
  missingClauses: { type: [missingClauseSchema], default: [] },
  protectiveClauses: { type: [String], default: [] },
  riskScore: { type: mongoose.Schema.Types.Mixed, default: {} },
  analysisStatus: {
    type: String,
    enum: ['processing', 'completed', 'failed'],
    default: 'completed',
  },
  storageMode: {
    type: String,
    enum: ['mongodb', 'memory'],
    default: 'mongodb',
  },
  lastError: { type: String, default: '' },
  warnings: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

export const ContractAnalysis = mongoose.model('ContractAnalysis', contractAnalysisSchema);
