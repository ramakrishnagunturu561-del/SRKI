import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pipeline } from 'stream';
import { promisify } from 'util';
import mongoose from 'mongoose';
import { ContractAnalysis } from '../models/ContractAnalysis.js';
import { askContractQuestion, runContractAnalysisPipeline } from '../services/contractOrchestrator.js';
import { compareContractAnalyses } from '../services/contractComparison.js';
import { generateAnnotatedContractPdf, generateRiskReportPdf } from '../services/contractReportGenerator.js';
import { safeMove } from '../utils/fileOps.js';
import {
  extractRequestUser,
  isAllowedContractFile,
  resolveSafePath,
  safeErrorMessage,
  sanitizePathSegment,
} from '../utils/security.js';
import { logProcess } from '../utils/logger.js';

const pump = promisify(pipeline);
const CONTRACTS_DIR = path.join(process.cwd(), 'data', 'contracts');

// In-memory store fallback when MongoDB is unavailable (keeps local demos smooth!)
const memoryContracts = new Map<string, any>();

function isMongoReady(): boolean {
  return mongoose.connection.readyState === 1;
}

async function saveAnalysisRecord(doc: any): Promise<any> {
  if (isMongoReady()) {
    const saved = await new ContractAnalysis({
      ...doc,
      storageMode: 'mongodb',
      updatedAt: new Date(),
    }).save();
    return saved.toObject();
  }
  const id = `mem_${crypto.randomUUID()}`;
  const record = { _id: id, ...doc, storageMode: 'memory', createdAt: new Date(), updatedAt: new Date() };
  memoryContracts.set(id, record);
  return record;
}

async function updateAnalysisRecord(id: string, doc: any): Promise<any> {
  if (memoryContracts.has(id)) {
    const prev = memoryContracts.get(id);
    const updated = { ...prev, ...doc, _id: id, storageMode: 'memory', updatedAt: new Date() };
    memoryContracts.set(id, updated);
    return updated;
  }
  if (isMongoReady() && mongoose.Types.ObjectId.isValid(id)) {
    return ContractAnalysis.findByIdAndUpdate(
      id,
      { ...doc, storageMode: 'mongodb', updatedAt: new Date() },
      { new: true },
    ).lean();
  }
  return null;
}

function isOwnerAllowed(doc: any, authUser: { id: string } | null): boolean {
  if (!authUser) return true; // Keep local demo accessible when no bearer token is attached
  if (!doc?.owner || doc.owner === 'anonymous') return true;
  return doc.owner === authUser.id;
}

async function findAnalysisById(id: string): Promise<any | null> {
  if (memoryContracts.has(id)) return memoryContracts.get(id);
  if (isMongoReady() && mongoose.Types.ObjectId.isValid(id)) {
    return ContractAnalysis.findById(id).lean();
  }
  return null;
}

async function listAnalyses(owner?: string): Promise<any[]> {
  const results: any[] = [];
  if (isMongoReady()) {
    const query = owner ? { owner } : {};
    const dbDocs = await ContractAnalysis.find(query)
      .select('-pages')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    results.push(...dbDocs);
  }
  for (const item of memoryContracts.values()) {
    if (!owner || item.owner === owner) {
      const { pages: _omit, ...summary } = item;
      results.push(summary);
    }
  }
  return results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function contractRoute(fastify: FastifyInstance) {
  // POST /api/contracts/analyze — Upload & run full Contract Clause Extractor + Risk Highlighter
  fastify.post('/api/contracts/analyze', async (req: FastifyRequest, reply: FastifyReply) => {
    const authUser = extractRequestUser(req.headers);
    const data = await req.file();
    if (!data) {
      return reply.code(400).send({ error: 'No contract file uploaded.' });
    }

    const originalFilename = sanitizePathSegment(data.filename || 'contract.pdf');
    if (!isAllowedContractFile(originalFilename)) {
      return reply.code(400).send({
        error: 'Unsupported file format. Please upload a PDF, DOCX, DOC, or TXT contract.',
      });
    }

    const ownerField = (data.fields?.userId as any)?.value;
    const owner = authUser?.id || (typeof ownerField === 'string' && ownerField ? ownerField : 'anonymous');

    const storedFilename = `${Date.now()}-${originalFilename}`;
    const tempPath = path.join(os.tmpdir(), `aurora-contract-${storedFilename}`);

    try {
      fs.mkdirSync(CONTRACTS_DIR, { recursive: true });
      await pump(data.file, fs.createWriteStream(tempPath));
      const stat = fs.statSync(tempPath);

      logProcess(`Contract analysis started: ${originalFilename} (${stat.size} bytes)`);
      const analysis = await runContractAnalysisPipeline(tempPath, originalFilename, storedFilename, stat.size);

      const finalPath = resolveSafePath(CONTRACTS_DIR, storedFilename);
      if (finalPath) {
        await safeMove(tempPath, finalPath);
      }

      const saved = await saveAnalysisRecord({ owner, ...analysis });
      logProcess(
        `Contract analysis complete: ${originalFilename} | Type=${analysis.contractType} | Score=${analysis.riskScore.overallScore}/100 | Clauses=${analysis.clauses.length}`,
      );

      return reply.send(saved);
    } catch (err: any) {
      if (fs.existsSync(tempPath)) {
        try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
      }
      fastify.log.error(err);
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to analyze contract.') });
    }
  });

  // GET /api/contracts — List contract analyses (summary view)
  fastify.get('/api/contracts', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const authUser = extractRequestUser(req.headers);
      const q = req.query as { userId?: string };
      const owner = authUser?.id || q?.userId || undefined;
      const list = await listAnalyses(owner);
      return reply.send(list);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to load contracts.') });
    }
  });

  // GET /api/contracts/:id — Fetch full contract analysis including pages
  fastify.get('/api/contracts/:id', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const authUser = extractRequestUser(req.headers);
      const { id } = req.params as { id: string };
      const doc = await findAnalysisById(id);
      if (!doc) return reply.code(404).send({ error: 'Contract analysis not found.' });
      if (!isOwnerAllowed(doc, authUser)) return reply.code(403).send({ error: 'Access denied.' });
      return reply.send(doc);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to fetch contract analysis.') });
    }
  });

  // POST /api/contracts/:id/reanalyze — Re-run full analysis pipeline on the stored contract file
  fastify.post('/api/contracts/:id/reanalyze', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const authUser = extractRequestUser(req.headers);
      const { id } = req.params as { id: string };
      const existing = await findAnalysisById(id);
      if (!existing) return reply.code(404).send({ error: 'Contract analysis not found.' });
      if (!isOwnerAllowed(existing, authUser)) return reply.code(403).send({ error: 'Access denied.' });

      const storedPath = existing.storedFilename ? resolveSafePath(CONTRACTS_DIR, existing.storedFilename) : null;
      if (!storedPath || !fs.existsSync(storedPath)) {
        return reply.code(404).send({ error: 'Original contract file is no longer available on disk for re-analysis.' });
      }

      const stat = fs.statSync(storedPath);
      logProcess(`Contract re-analysis started: ${existing.originalFilename}`);
      const fresh = await runContractAnalysisPipeline(storedPath, existing.originalFilename, existing.storedFilename, stat.size);
      const updated = await updateAnalysisRecord(id, fresh);
      return reply.send(updated);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to re-analyze contract.') });
    }
  });

  // DELETE /api/contracts/:id — Delete analysis & stored file
  fastify.delete('/api/contracts/:id', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const authUser = extractRequestUser(req.headers);
      const { id } = req.params as { id: string };
      const doc = await findAnalysisById(id);
      if (!doc) return reply.code(404).send({ error: 'Contract analysis not found.' });
      if (!isOwnerAllowed(doc, authUser)) return reply.code(403).send({ error: 'Access denied.' });

      if (doc.storedFilename) {
        const filePath = resolveSafePath(CONTRACTS_DIR, doc.storedFilename);
        if (filePath && fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch { /* ignore */ }
        }
      }

      if (memoryContracts.has(id)) {
        memoryContracts.delete(id);
      } else if (isMongoReady() && mongoose.Types.ObjectId.isValid(id)) {
        await ContractAnalysis.findByIdAndDelete(id);
      }

      return reply.send({ success: true });
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to delete contract analysis.') });
    }
  });

  // POST /api/contracts/:id/chat — Contract-specific AI assistant with page/clause citations
  fastify.post('/api/contracts/:id/chat', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = req.params as { id: string };
      const body = req.body as { message?: string };
      const question = String(body?.message || '').trim();
      if (!question) return reply.code(400).send({ error: 'Question message is required.' });

      const doc = await findAnalysisById(id);
      if (!doc) return reply.code(404).send({ error: 'Contract analysis not found.' });

      const result = await askContractQuestion(doc, question);
      return reply.send(result);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to answer contract question.') });
    }
  });

  // POST /api/contracts/compare — Compare two contract versions by IDs OR uploaded files
  fastify.post('/api/contracts/compare', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const contentType = String(req.headers['content-type'] || '');

      if (contentType.includes('multipart/form-data')) {
        const tempPaths: Array<{ path: string; name: string; stored: string; size: number }> = [];
        try {
          fs.mkdirSync(CONTRACTS_DIR, { recursive: true });
          const parts = req.parts();
          for await (const part of parts) {
            if (part.type === 'file') {
              const name = sanitizePathSegment(part.filename || 'version.pdf');
              if (!isAllowedContractFile(name)) {
                return reply.code(400).send({ error: `Unsupported file format: ${name}` });
              }
              const stored = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${name}`;
              const tempPath = path.join(os.tmpdir(), `aurora-cmp-${stored}`);
              await pump(part.file, fs.createWriteStream(tempPath));
              const size = fs.statSync(tempPath).size;
              tempPaths.push({ path: tempPath, name, stored, size });
            }
          }

          if (tempPaths.length < 2) {
            return reply.code(400).send({ error: 'Please upload two contract files (Version A and Version B).' });
          }

          const [fileA, fileB] = tempPaths;
          const analysisA = await runContractAnalysisPipeline(fileA!.path, fileA!.name, fileA!.stored, fileA!.size);
          const analysisB = await runContractAnalysisPipeline(fileB!.path, fileB!.name, fileB!.stored, fileB!.size);

          for (const f of [fileA!, fileB!]) {
            if (fs.existsSync(f.path)) {
              try { fs.unlinkSync(f.path); } catch { /* ignore */ }
            }
          }

          const comparison = compareContractAnalyses(analysisA, analysisB);
          return reply.send({ comparison, versionA: analysisA, versionB: analysisB });
        } catch (err) {
          for (const f of tempPaths) {
            if (fs.existsSync(f.path)) {
              try { fs.unlinkSync(f.path); } catch { /* ignore */ }
            }
          }
          throw err;
        }
      }

      const body = req.body as { contractAId?: string; contractBId?: string };
      if (!body?.contractAId || !body?.contractBId) {
        return reply.code(400).send({ error: 'Provide contractAId and contractBId (or upload two files).' });
      }
      const docA = await findAnalysisById(body.contractAId);
      const docB = await findAnalysisById(body.contractBId);
      if (!docA || !docB) {
        return reply.code(404).send({ error: 'One or both contract analyses were not found.' });
      }

      const comparison = compareContractAnalyses(docA, docB);
      return reply.send({ comparison });
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to compare contracts.') });
    }
  });

  // GET /api/contracts/:id/report-pdf — Download professional Risk Assessment PDF report
  fastify.get('/api/contracts/:id/report-pdf', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = req.params as { id: string };
      const doc = await findAnalysisById(id);
      if (!doc) return reply.code(404).send({ error: 'Contract analysis not found.' });

      const pdfBuffer = await generateRiskReportPdf(doc);
      const safeName = sanitizePathSegment(doc.title || 'contract').replace(/\s+/g, '_');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="Aurora_Risk_Report_${safeName}.pdf"`);
      return reply.send(pdfBuffer);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to generate PDF report.') });
    }
  });

  // GET /api/contracts/:id/annotated-pdf — Download color-highlighted Annotated Contract PDF
  fastify.get('/api/contracts/:id/annotated-pdf', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = req.params as { id: string };
      const doc = await findAnalysisById(id);
      if (!doc) return reply.code(404).send({ error: 'Contract analysis not found.' });

      const pdfBuffer = await generateAnnotatedContractPdf(doc);
      const safeName = sanitizePathSegment(doc.title || 'contract').replace(/\s+/g, '_');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="Aurora_Annotated_${safeName}.pdf"`);
      return reply.send(pdfBuffer);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to generate annotated PDF.') });
    }
  });
}
