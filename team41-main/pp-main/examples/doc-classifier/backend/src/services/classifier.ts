import { splitIntoChunks } from '../utils/chunker';
import path from 'path';
import * as dotenv from 'dotenv';
import * as fs from 'fs/promises';
import { countGeminiTokens } from '../utils/tokenizer.js';
import { logProcess } from '../utils/logger';
import { getGeminiConfig, getGeminiModel, getGeminiModelCandidates } from '../utils/geminiClient';
import { extractPdfText } from '../utils/pdfFallback';
import { extractDocxText } from '../utils/docxFallback';
import { extractDocumentWithPages } from '../utils/pageExtractor.js';
import { classifyContract } from './contractClassifier.js';
import { extractContractClauses } from './clauseExtractor.js';
import { analyzeContractRisks } from './contractRiskAnalyzer.js';
import { detectMissingClauses } from './missingClauseDetector.js';
import { calculateContractRiskScore } from './riskScoring.js';

/**
 * Helper to determine if the current Gemini model supports native PDF ingestion.
 */
function modelSupportsPdf(): boolean {
  const { primaryModel } = getGeminiConfig();
  return /gemini-(helium|4-hydrogen)/i.test(primaryModel);
}

// Initialise centralized Gemini primary model.
const model = getGeminiModel();
let parser: any = null;

const classifierUnavailable = new Map<string, number>();

async function callGeminiWithTimeout(modelInstance: any, prompt: string, timeoutMs = 12000) {
  return Promise.race([
    modelInstance.generateContent(prompt),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Gemini request timed out after ${timeoutMs / 1000}s`)), timeoutMs),
    ),
  ]);
}

/**
 * Generate content using Gemini (PRIMARY_MODEL -> FALLBACK_MODEL) with fast timeout & cache.
 */
async function generateWithFallback(
  model: any,
  prompt: string,
): Promise<string> {

  // ── Skip Gemini if explicitly disabled ──────────────────────────────────────
  if (process.env.SKIP_GEMINI === 'true') {
    return JSON.stringify({
      category: 'Unknown', confidence: 0,
      summary: 'Gemini is disabled (SKIP_GEMINI=true). Set SKIP_GEMINI=false in .env to enable AI analysis.',
      clauses: [], risks: ['Enable Gemini in .env to run AI classification.'],
      due_date: null, reminder_days: 7,
    });
  }

  // ── Gemini (PRIMARY_MODEL -> FALLBACK_MODEL) ────────────────────────────────
  const candidates = getGeminiModelCandidates();
  let lastErrorMsg = '';
  for (const modelId of candidates) {
    const failedAt = classifierUnavailable.get(modelId);
    if (failedAt && Date.now() - failedAt < 5 * 60 * 1000) {
      console.info(`Skipping Gemini "${modelId}" (recently unreachable/unavailable).`);
      continue;
    }
    const activeModel = getGeminiModel(modelId);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.info(`Sending prompt to Gemini "${modelId}" (attempt ${attempt})…`);
        const result: any = await callGeminiWithTimeout(activeModel, prompt, 12000);
        const text = result.response.text();
        console.info(`Gemini "${modelId}" responded successfully.`);
        return text;
      } catch (e: any) {
        const msg = (e?.message ?? '');
        lastErrorMsg = msg;
        console.warn(`Gemini "${modelId}" error (attempt ${attempt}):`, msg.slice(0, 200));

        const is429 = msg.includes('429') || msg.includes('Too Many Requests') || msg.includes('quota');
        const isAuth = msg.includes('401') || msg.includes('403') || /api key/i.test(msg);
        const is404 = msg.includes('404') || msg.toLowerCase().includes('not found');
        const isNetOrTimeout = /fetch failed|timed out|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg);

        // Hard auth/key errors – cannot recover by switching models
        if (isAuth) {
          classifierUnavailable.set(modelId, Date.now());
          const hint = 'Invalid API key. Check GEMINI_API_KEY in .env.';
          console.warn('Gemini auth error – cannot recover:', hint);
          return JSON.stringify({
            category: 'Unknown', confidence: 0,
            summary: `Gemini config error: ${hint}`,
            clauses: [], risks: [hint], due_date: null, reminder_days: 7,
          });
        }

        // Model unavailable or network unreachable – cache briefly & fail fast
        if (is404 || isNetOrTimeout) {
          classifierUnavailable.set(modelId, Date.now());
          console.warn(`Model "${modelId}" unavailable (${is404 ? '404' : 'network/timeout'}) – trying next configured model if available.`);
          break;
        }

        // On first 429 wait the suggested delay then retry once
        if (is429 && attempt === 1) {
          const delayMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/);
          const waitSec = delayMatch && delayMatch[1] ? Math.min(parseInt(delayMatch[1]), 8) : 5;
          console.warn(`Rate limited on "${modelId}" – waiting ${waitSec}s then retrying…`);
          await new Promise(r => setTimeout(r, waitSec * 1000));
          continue;
        }

        break;
      }
    }
  }

  // ── Return clean error when all configured Gemini models fail ───────────────
  return JSON.stringify({
    category: 'Unknown', confidence: 0,
    summary: `Gemini models unavailable (${candidates.join(', ')}): ${lastErrorMsg.slice(0, 140)}.`,
    clauses: [], risks: [`Verify model IDs (${candidates.join(', ')}) and GEMINI_API_KEY in .env.`],
    due_date: null, reminder_days: 7,
  });
  // Should not reach here
  return JSON.stringify({ category: 'Unknown', confidence: 0, summary: 'Unexpected error.', clauses: [], risks: [] });
}

/**
 * Process a document (PDF, DOCX, image, etc.) and return a structured classification.
 */
export async function processDocument(filePath: string) {
  const startTime = Date.now();

  // Load LiteParse lazily (may be heavy or not yet built)
  if (!parser) {
    try {
      const { LiteParse } = await import('../../../../../dist/src/lib.js');
      parser = new LiteParse();
    } catch (importErr: any) {
      console.warn('LiteParse dist not available, using fallback extractors:', importErr?.message || importErr);
    }
  }

  // 1️⃣ Primary extraction via LiteParse (single pass — reused for contract analysis)
  let textContent = '';
  let extractedPages: Array<{ pageNumber: number; text: string }> = [];
  let extractionMethod = 'none';
  if (parser) {
    try {
      const parsed = await parser.parse(filePath);
      textContent = parsed.text || '';
      if (Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        extractedPages = parsed.pages
          .map((p: any, idx: number) => ({
            pageNumber: typeof p.pageNum === 'number' ? p.pageNum : idx + 1,
            text: String(p.text || '').trim(),
          }))
          .filter((p: any) => p.text.length > 0);
        extractionMethod = 'liteparse';
      }
    } catch (parseErr: any) {
      console.error('Primary parsing failed:', parseErr);
    }
  }

  // 2️⃣ Fallback parsers for PDF and DOCX when nothing extracted
  if (!textContent) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.docx' || ext === '.doc') {
      const fallback = await extractDocxText(filePath);
      if (fallback) {
        console.info('DOCX fallback parser succeeded.');
        textContent = fallback;
      }
    } else if (ext === '.pdf') {
      const fallback = await extractPdfText(filePath);
      if (fallback) {
        console.info('PDF fallback parser succeeded.');
        textContent = fallback;
      }
      if (!textContent) {
        console.warn('PDF fallback returned empty text – cannot classify.');
        return {
          documentType: 'Unknown',
          confidenceScore: '0%',
          processingTime: `${((Date.now() - startTime) / 1000).toFixed(2)} sec`,
          summary: 'PDF content could not be extracted.',
          clauses: [],
          risks: [],
          due_date: null,
          reminder_days: 7,
        };
      }
    }
    console.log(`Extracted text length: ${textContent.length}`);
  }

  // 3️⃣ Optional text cleaning (controlled via env)
  if (process.env.ENABLE_TEXT_CLEANING === 'true') {
    const {
      stripBoilerplate,
      compressPhrasing,
      keepStructureDropFiller,
      summarizeExtractively,
    } = await import('../utils/textCleaner.ts');
    textContent = stripBoilerplate(textContent);
    textContent = compressPhrasing(textContent);
    textContent = keepStructureDropFiller(textContent);
    const sections = textContent.split(/\n(?=#+\s)/);
    textContent = summarizeExtractively(sections);
  }

  // 4️⃣ Enforce token budget
  const targetTokens = process.env.TARGET_TOKENS ? parseInt(process.env.TARGET_TOKENS) : 500;
  const approxCharsPerToken = 4;
  const maxChars = targetTokens * approxCharsPerToken;
  const actualTokens = await countGeminiTokens(textContent);
  logProcess(`Estimated tokens: ${actualTokens}`);
  if (textContent.length > maxChars) {
    logProcess(`Truncating text from ${textContent.length} to ${maxChars} chars.`);
    textContent = textContent.slice(0, maxChars);
  }

  // 5️⃣ Determine mime type for Gemini/Ollama
  const fileExt = path.extname(filePath).toLowerCase();
  const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(fileExt);
  const docType = isImage ? 'image' : 'document';
  let mimeType: string | null = null;
  if (['.jpg', '.jpeg'].includes(fileExt)) mimeType = 'image/jpeg';
  else if (fileExt === '.png') mimeType = 'image/png';
  else if (fileExt === '.webp') mimeType = 'image/webp';
  else if (fileExt === '.pdf') mimeType = 'application/pdf';
  else if (fileExt === '.docx' || fileExt === '.doc')
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  // 6️⃣ Chunk the extracted (or fallback) text (heading‑aware)
  const maxChunkTokens = process.env.CHUNK_MAX_TOKENS ? parseInt(process.env.CHUNK_MAX_TOKENS) : 50000;
  const headingSections = textContent.split(/\n(?=#+\s)/);
  const chunks: string[] = [];
  for (const sec of headingSections) {
    const secChunks = splitIntoChunks(sec, maxChunkTokens);
    chunks.push(...secChunks);
  }
  console.log(`Document split into ${chunks.length} chunk(s) (heading-aware)`);

  // 7️⃣ Build prompt template
  const basePrompt = `You are an expert ${docType} classifier.
Classify the provided ${docType} into exactly one of these predefined categories:
- Identity Proofs (e.g., Aadhaar, PAN, Driving Licence, Passport)
- Financial Documents (e.g., Bank Statements, Invoices, Receipts, Debit/Credit Cards)
- Government Certificates (e.g., Income Certificate, Caste Certificate, Domicile)
- Legal Agreements
- Compliance Documents
- Tax Documents
- Business Registration Documents
- Presentations / Pitch Decks
- Academic / Project Proposals
- Unknown (if it doesn't fit the above)

SPECIAL INSTRUCTIONS FOR DEADLINES:
- For Debit/Credit Cards, find the "Expiry Date" or "Valid Thru" and set as "due_date".
- For Income/Caste Certificates, find the "Validity Period" or "Expiry Date" and set as "due_date".
- If a document has an expiration or renewal date, ALWAYS extract it.

You must return ONLY a JSON response matching this exact structure:
{
  "category": "category name",
  "confidence": <number between 0 and 100>,
  "summary": "A 2-3 sentence overview of the ${docType} contents",
  "clauses": ["Key point/clause 1", "Key point/clause 2"],
  "risks": ["Potential risk or red flag 1", "Potential risk 2 (if any)"],
  "due_date": "YYYY-MM-DD or null if no deadline/expiry/renewal date found",
  "reminder_days": <number of days before the due_date to remind the user, e.g. 7 or 14>
}`;

  const chunkResults: string[] = [];
  const aggregateMode = process.env.CHUNK_AGGREGATE_MODE ?? 'concatenate';

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i];
    const tokenCount = await countGeminiTokens(chunkText);
    console.log(`Chunk ${i + 1} token count: ${tokenCount}`);

    const promptChunk = `${basePrompt}\n\nExtracted Text (part ${i + 1}/${chunks.length}):\n---\n${chunkText}\n---\n\nIMPORTANT: Reply with ONLY valid JSON. Do not include any explanation, markdown, or code fences.`;

    // Always generate using text only (LiteParse output). The model receives the extracted text.
    const text = await generateWithFallback(model, promptChunk);
    const result = { response: { text: () => text } };
    const chunkResponse = result.response.text();
    chunkResults.push(chunkResponse);
  }

  // 8️⃣ Aggregate results
  let finalResult: any;
  if (aggregateMode === 'rawArray') {
    finalResult = chunkResults;
  } else if (aggregateMode === 'summarize') {
    const concat = chunkResults.join('\n---\n');
    const summaryPrompt = `Summarize the following classification results into a concise overall classification:\n\n${concat}`;
    const summaryRes = await model.generateContent(summaryPrompt);
    finalResult = summaryRes.response.text();
  } else {
    finalResult = chunkResults.join('\n---\n');
  }

  // 9️⃣ Parse classification JSON
  // Extract JSON block in case the model wrapped it in markdown/text
  function extractJson(raw: string): any {
    if (!raw) return null;
    // Remove markdown code fences if present
    const stripped = raw.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();
    // Try parsing the whole thing first
    try { return JSON.parse(stripped); } catch (_) {}
    // Try to find the first {...} block
    const match = stripped.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch (_) {}
    }
    return null;
  }

  let classification = extractJson(finalResult);
  if (!classification) {
    console.warn('Could not parse model response as JSON. Raw response:', finalResult?.slice(0, 300));
    classification = {
      category: 'Unknown',
      confidence: 0,
      summary: 'Could not parse model response.',
      clauses: [],
      risks: ['The model did not return valid JSON. Check server logs.'],
    };
  }

  const processingTime = ((Date.now() - startTime) / 1000).toFixed(2);
  const categoryName = String(classification.category || 'Unknown');
  const isContractCategory = /legal|agreement|contract|nda|employment|lease|rental|vendor|partnership|service/i.test(categoryName);

  // Fast local check avoids an extra redundant AI round-trip for non-contract documents
  const looksLikeContractText = /\b(whereas|hereinafter|indemnif|termination|governing law|liability|confidential information|non-disclosure|arbitration|force majeure|liquidated damages|payment terms|intellectual property)\b/i.test(textContent);

  // If recognized as a contract, reuse already-extracted pages (no duplicate PDF/DOCX parse!)
  if (isContractCategory || looksLikeContractText) {
    try {
      const pagesToUse = extractedPages.length > 0
        ? extractedPages
        : (await extractDocumentWithPages(filePath)).pages;
      const fullContractText = pagesToUse.map((p) => p.text).join('\n\n') || textContent;

      if (pagesToUse.length > 0 && fullContractText.length >= 20) {
        const effectiveType = isContractCategory ? categoryName : 'Legal Agreement';
        const clauseResult = await extractContractClauses(pagesToUse, effectiveType);
        const riskResult = await analyzeContractRisks(clauseResult.clauses, pagesToUse, effectiveType);
        const missingClauses = detectMissingClauses(clauseResult.clauses, fullContractText, effectiveType);
        const riskScore = calculateContractRiskScore(
          clauseResult.clauses,
          riskResult.risks,
          missingClauses,
          riskResult.protectiveClauses,
        );

        const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
        return {
          documentType: effectiveType,
          confidenceScore: `${classification.confidence || 0}%`,
          processingTime: `${totalTime} sec`,
          summary: riskResult.executiveSummary || classification.summary || 'Contract analyzed.',
          clauses: clauseResult.clauses.map((c) => `${c.clauseName} (p. ${c.pageNumber}): ${c.explanation}`),
          risks: riskResult.risks.map((r) => `[${r.severity}] ${r.title} (p. ${r.pageNumber}): ${r.explanation}`),
          due_date: classification.due_date || null,
          reminder_days: classification.reminder_days || 7,

          // Unified Contract Intelligence payload
          isContract: true,
          contractType: effectiveType,
          pageCount: pagesToUse.length,
          extractionMethod: extractionMethod !== 'none' ? extractionMethod : 'fallback',
          aiModelUsed: riskResult.modelUsed !== 'none' ? riskResult.modelUsed : clauseResult.modelUsed,
          riskScore,
          contractClauses: clauseResult.clauses,
          contractRisks: riskResult.risks,
          missingClauses,
          protectiveClauses: riskResult.protectiveClauses,
          pages: pagesToUse,
        };
      }
    } catch (contractErr: any) {
      console.warn('Automatic contract enrichment skipped:', contractErr?.message || contractErr);
    }
  }

  // Ordinary (non-contract) document result with deterministic risk summary
  const plainRisks: string[] = Array.isArray(classification.risks) ? classification.risks : [];
  const plainScore = Math.min(100, plainRisks.length * 18);
  const plainCategory =
    plainScore >= 75 ? 'CRITICAL RISK'
      : plainScore >= 50 ? 'HIGH RISK'
        : plainScore >= 25 ? 'MEDIUM RISK'
          : plainScore > 0 ? 'LOW RISK'
            : 'NO IDENTIFIED RISK';

  return {
    documentType: categoryName,
    confidenceScore: `${classification.confidence}%`,
    processingTime: `${processingTime} sec`,
    summary: classification.summary || 'No summary available.',
    clauses: classification.clauses || [],
    risks: plainRisks,
    due_date: classification.due_date || null,
    reminder_days: classification.reminder_days || 7,
    isContract: false,
    contractType: '',
    riskScore: {
      overallScore: plainScore,
      overallCategory: plainCategory,
      criticalCount: 0,
      highCount: plainRisks.length > 2 ? plainRisks.length : 0,
      mediumCount: plainRisks.length > 0 && plainRisks.length <= 2 ? plainRisks.length : 0,
      lowCount: 0,
      noRiskCount: plainRisks.length === 0 ? 1 : 0,
      missingEssentialCount: 0,
      unclearCount: 0,
      protectiveCount: 0,
      formulaExplanation: 'Standard document risk score based on count of flagged issues (no fabricated values).',
      exposureSummary: plainRisks.length > 0 ? 'Review flagged items before taking action.' : 'No significant risks identified.',
    },
  };
}
