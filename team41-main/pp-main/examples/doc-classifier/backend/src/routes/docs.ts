import type { FastifyInstance, FastifyReply } from 'fastify';
import { Document } from '../models/Document.js';
import { generateAnnotatedContractPdf, generateRiskReportPdf } from '../services/contractReportGenerator.js';
import { safeErrorMessage, sanitizePathSegment } from '../utils/security.js';

export async function docsRoute(fastify: FastifyInstance) {
  fastify.get('/api/documents/:userId', async (req: any, reply: FastifyReply) => {
    const { userId } = req.params;
    const docs = await Document.find({ owner: userId }).sort({ createdAt: -1 });
    return reply.send(docs);
  });

  fastify.post('/api/documents', async (req: any, reply: FastifyReply) => {
    const { userId, ...docData } = req.body || {};
    if (!userId) return reply.code(400).send({ error: 'User ID required. Please log in again.' });

    const doc = new Document({ owner: userId, ...docData });
    await doc.save();
    return reply.send(doc);
  });

  fastify.delete('/api/documents/:id', async (req: any, reply: FastifyReply) => {
    const { id } = req.params;
    await Document.findByIdAndDelete(id);
    return reply.send({ success: true });
  });

  // Unified PDF Risk Assessment Report (works for contracts and ordinary documents)
  fastify.get('/api/documents/:id/report-pdf', async (req: any, reply: FastifyReply) => {
    try {
      const doc = await Document.findById(req.params.id).lean();
      if (!doc) return reply.code(404).send({ error: 'Document not found.' });

      const pdfPayload = {
        ...doc,
        contractType: (doc as any).contractType || (doc as any).documentType || 'Document',
        executiveSummary: (doc as any).summary || '',
        clauses: (doc as any).isContract && Array.isArray((doc as any).contractClauses) ? (doc as any).contractClauses : [],
        risks: (doc as any).isContract && Array.isArray((doc as any).contractRisks) ? (doc as any).contractRisks : [],
        missingClauses: Array.isArray((doc as any).missingClauses) ? (doc as any).missingClauses : [],
        protectiveClauses: Array.isArray((doc as any).protectiveClauses) ? (doc as any).protectiveClauses : [],
      };

      const pdfBuffer = await generateRiskReportPdf(pdfPayload);
      const safeName = sanitizePathSegment((doc as any).title || 'document').replace(/\s+/g, '_');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="Aurora_Report_${safeName}.pdf"`);
      return reply.send(pdfBuffer);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to generate PDF report.') });
    }
  });

  // Unified Annotated Contract PDF (color-highlighted original wording)
  fastify.get('/api/documents/:id/annotated-pdf', async (req: any, reply: FastifyReply) => {
    try {
      const doc = await Document.findById(req.params.id).lean();
      if (!doc) return reply.code(404).send({ error: 'Document not found.' });

      const pdfPayload = {
        ...doc,
        contractType: (doc as any).contractType || (doc as any).documentType || 'Document',
        clauses: Array.isArray((doc as any).contractClauses) ? (doc as any).contractClauses : [],
        pages: Array.isArray((doc as any).pages) ? (doc as any).pages : [],
      };

      const pdfBuffer = await generateAnnotatedContractPdf(pdfPayload);
      const safeName = sanitizePathSegment((doc as any).title || 'document').replace(/\s+/g, '_');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="Aurora_Annotated_${safeName}.pdf"`);
      return reply.send(pdfBuffer);
    } catch (err: any) {
      return reply.code(500).send({ error: safeErrorMessage(err, 'Failed to generate annotated PDF.') });
    }
  });
}
