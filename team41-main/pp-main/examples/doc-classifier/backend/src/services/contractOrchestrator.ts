import * as path from 'path';
import { extractDocumentWithPages } from '../utils/pageExtractor.js';
import { generateWithAiFallback } from '../utils/aiClient.js';
import { classifyContract } from './contractClassifier.js';
import { extractContractClauses } from './clauseExtractor.js';
import { analyzeContractRisks } from './contractRiskAnalyzer.js';
import { detectMissingClauses } from './missingClauseDetector.js';
import { calculateContractRiskScore } from './riskScoring.js';

export interface FullContractAnalysisPayload {
  title: string;
  originalFilename: string;
  storedFilename: string;
  fileExtension: string;
  fileSizeBytes: number;
  isContract: boolean;
  contractType: string;
  classificationConfidence: number;
  classificationReason: string;
  executiveSummary: string;
  pageCount: number;
  extractionMethod: string;
  aiModelUsed: string;
  processingTimeSec: number;
  pages: Array<{ pageNumber: number; text: string }>;
  clauses: any[];
  risks: any[];
  missingClauses: any[];
  protectiveClauses: string[];
  riskScore: any;
  analysisStatus: 'processing' | 'completed' | 'failed';
  warnings: string[];
}

/**
 * Full end-to-end Contract Clause Extraction & Risk Highlighting pipeline.
 */
export async function runContractAnalysisPipeline(
  filePath: string,
  originalFilename: string,
  storedFilename: string,
  fileSizeBytes: number,
): Promise<FullContractAnalysisPayload> {
  const start = Date.now();
  const ext = path.extname(originalFilename).toLowerCase();
  const warnings: string[] = [];

  // 1. Page-aware extraction (LiteParse -> mammoth/pdf-parse fallback)
  const extracted = await extractDocumentWithPages(filePath);
  if (!extracted.fullText || extracted.fullText.trim().length < 20) {
    throw new Error('Could not extract readable text from the uploaded file. Please upload a text-based PDF, DOCX, or TXT file.');
  }

  // 2. Contract classification
  const classification = await classifyContract(extracted.fullText);
  warnings.push(...classification.warnings);

  // 3. Clause extraction (chunked across all pages)
  const clauseResult = await extractContractClauses(extracted.pages, classification.contractType);
  warnings.push(...clauseResult.warnings);

  // 4. Contextual risk analysis
  const riskResult = await analyzeContractRisks(clauseResult.clauses, extracted.pages, classification.contractType);
  warnings.push(...riskResult.warnings);

  // 5. Missing & unclear clause detection (contract-type aware)
  const missingClauses = detectMissingClauses(clauseResult.clauses, extracted.fullText, classification.contractType);

  // 6. Transparent deterministic risk scoring (0-100)
  const riskScore = calculateContractRiskScore(
    clauseResult.clauses,
    riskResult.risks,
    missingClauses,
    riskResult.protectiveClauses,
  );

  const processingTimeSec = Math.round(((Date.now() - start) / 1000) * 100) / 100;
  const title = originalFilename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || originalFilename;

  return {
    title,
    originalFilename,
    storedFilename,
    fileExtension: ext,
    fileSizeBytes,
    isContract: classification.isContract,
    contractType: classification.contractType,
    classificationConfidence: classification.confidence,
    classificationReason: classification.reason,
    executiveSummary: riskResult.executiveSummary,
    pageCount: extracted.pageCount,
    extractionMethod: extracted.method,
    aiModelUsed: riskResult.modelUsed !== 'none' ? riskResult.modelUsed : clauseResult.modelUsed,
    processingTimeSec,
    pages: extracted.pages,
    clauses: clauseResult.clauses,
    risks: riskResult.risks,
    missingClauses,
    protectiveClauses: riskResult.protectiveClauses,
    riskScore,
    analysisStatus: 'completed',
    warnings: Array.from(new Set(warnings)),
  };
}

/**
 * Contract-specific AI assistant with page and clause references.
 */
export async function askContractQuestion(analysis: any, question: string): Promise<{ answer: string; modelUsed: string }> {
  const clausesSummary = (analysis.clauses || [])
    .map(
      (c: any) =>
        `• ${c.clauseName} [Page ${c.pageNumber}${c.sectionNumber ? `, §${c.sectionNumber}` : ''}] (${c.riskLevel}): "${String(c.originalText || '').slice(0, 400)}"`,
    )
    .join('\n');

  const risksSummary = (analysis.risks || [])
    .map(
      (r: any) =>
        `• [${r.severity}] ${r.title} (Page ${r.pageNumber}, ${r.clauseReference}): ${r.explanation} | Suggested: ${r.suggestedImprovement}`,
    )
    .join('\n');

  const missingSummary = (analysis.missingClauses || [])
    .filter((m: any) => m.status !== 'NOT_NECESSARY')
    .map((m: any) => `• [${m.status}] ${m.clauseName}: ${m.explanation}`)
    .join('\n');

  const prompt = `You are Aurora.ai, an expert AI Contract Analysis Assistant.
Answer the user's question strictly using the contract analysis and text provided below.

Rules:
- Always cite exact page numbers and clause names/sections whenever available (e.g., "Liability Clause, Page 3, §8.1").
- Use clear, plain English.
- If something is NOT present in the contract, clearly state that it is not found. Do NOT invent provisions.
- Remind the user briefly when appropriate that this is informational guidance, not formal legal advice.

CONTRACT: ${analysis.title} (${analysis.contractType})
OVERALL RISK SCORE: ${analysis.riskScore?.overallScore ?? 0}/100 (${analysis.riskScore?.overallCategory || 'UNKNOWN'})

EXTRACTED CLAUSES:
${clausesSummary || '(none extracted)'}

IDENTIFIED RISKS:
${risksSummary || '(none identified)'}

MISSING / UNCLEAR CLAUSES:
${missingSummary || '(none flagged)'}

USER QUESTION:
"${question}"`;

  const ai = await generateWithAiFallback(prompt, { preferJson: false });
  if (!ai.text || ai.modelUsed === 'heuristic-fallback') {
    const topRisks = (analysis.risks || [])
      .slice(0, 3)
      .map((r: any) => `- [${r.severity}] ${r.title} (Page ${r.pageNumber}): ${r.explanation}`)
      .join('\n');
    return {
      modelUsed: 'heuristic',
      answer:
        `AI provider is currently unavailable, so here is a direct summary from the stored analysis for "${analysis.title}" (Risk Score: ${analysis.riskScore?.overallScore ?? 0}/100):\n\n` +
        (topRisks || 'No significant risks were flagged in the extracted clauses.') +
        `\n\n(Note: Informational summary only, not legal advice.)`,
    };
  }

  return { answer: ai.text, modelUsed: ai.modelUsed };
}
