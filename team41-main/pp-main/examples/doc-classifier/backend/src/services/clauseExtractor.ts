import { extractJsonFromText, generateWithAiFallback } from '../utils/aiClient.js';
import { locateTextPage, type ExtractedPage } from '../utils/pageExtractor.js';

export type RiskLevel =
  | 'CRITICAL RISK'
  | 'HIGH RISK'
  | 'MEDIUM RISK'
  | 'LOW RISK'
  | 'NO IDENTIFIED RISK';

export const TARGET_CLAUSE_NAMES = [
  'Payment Terms',
  'Termination Clause',
  'Confidentiality Clause',
  'Liability Clause',
  'Indemnification Clause',
  'Intellectual Property Rights',
  'Dispute Resolution',
  'Governing Law',
  'Penalty Clause',
  'Renewal Clause',
  'Non-Compete Clause',
  'Data Protection Clause',
  'Force Majeure',
  'Notice Period',
  'Warranty and Guarantee',
] as const;

export type TargetClauseName = (typeof TARGET_CLAUSE_NAMES)[number];

export interface ExtractedClause {
  clauseName: string;
  originalText: string;
  pageNumber: number;
  sectionNumber: string;
  explanation: string;
  potentialImpact: string;
  riskLevel: RiskLevel;
  reason: string;
  recommendedAction: string;
}

export interface ClauseExtractionResult {
  clauses: ExtractedClause[];
  modelUsed: string;
  warnings: string[];
}

const VALID_RISK_LEVELS = new Set<RiskLevel>([
  'CRITICAL RISK',
  'HIGH RISK',
  'MEDIUM RISK',
  'LOW RISK',
  'NO IDENTIFIED RISK',
]);

export function normalizeRiskLevel(raw: unknown): RiskLevel {
  const s = String(raw || '').toUpperCase().trim();
  if (VALID_RISK_LEVELS.has(s as RiskLevel)) return s as RiskLevel;
  if (s.includes('CRITICAL')) return 'CRITICAL RISK';
  if (s.includes('HIGH')) return 'HIGH RISK';
  if (s.includes('MEDIUM') || s.includes('MODERATE')) return 'MEDIUM RISK';
  if (s.includes('LOW')) return 'LOW RISK';
  return 'NO IDENTIFIED RISK';
}

/**
 * Group pages into overlapping chunks (~14,000 chars each) so long contracts are analyzed
 * completely without silent truncation.
 */
function buildPageChunks(pages: ExtractedPage[], maxChars = 14000): ExtractedPage[][] {
  if (pages.length === 0) return [];
  const chunks: ExtractedPage[][] = [];
  let current: ExtractedPage[] = [];
  let size = 0;

  for (const page of pages) {
    if (current.length > 0 && size + page.text.length > maxChars) {
      chunks.push(current);
      // Carry forward the last page to avoid splitting clauses across boundaries
      const lastPage = current[current.length - 1];
      current = lastPage ? [lastPage] : [];
      size = current.reduce((acc, p) => acc + p.text.length, 0);
    }
    current.push(page);
    size += page.text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

const HEURISTIC_PATTERNS: Array<{ name: TargetClauseName; regex: RegExp }> = [
  { name: 'Payment Terms', regex: /\b(payment|invoice|fees?|compensation|rent|salary|due within|net \d+)\b/i },
  { name: 'Termination Clause', regex: /\b(terminat(e|ion)|cancel(lation)?|end this agreement)\b/i },
  { name: 'Confidentiality Clause', regex: /\b(confidential|non-disclosure|trade secret|proprietary information)\b/i },
  { name: 'Liability Clause', regex: /\b(liability|limitation of liability|consequential damages|aggregate liability)\b/i },
  { name: 'Indemnification Clause', regex: /\b(indemnif(y|ication)|hold harmless|defend)\b/i },
  { name: 'Intellectual Property Rights', regex: /\b(intellectual property|copyright|patent|trademark|work for hire|ip ownership)\b/i },
  { name: 'Dispute Resolution', regex: /\b(arbitration|mediation|dispute resolution|jurisdiction|courts? of)\b/i },
  { name: 'Governing Law', regex: /\b(governing law|laws of the state|governed by and construed)\b/i },
  { name: 'Penalty Clause', regex: /\b(penalt(y|ies)|liquidated damages|late fee|forfeit|fine of)\b/i },
  { name: 'Renewal Clause', regex: /\b(auto-?renew|automatically renew|renewal term|extend(ed)? for)\b/i },
  { name: 'Non-Compete Clause', regex: /\b(non-?compete|not compete|restrictive covenant|non-solicitation)\b/i },
  { name: 'Data Protection Clause', regex: /\b(data protection|personal data|gdpr|privacy|security breach|data controller)\b/i },
  { name: 'Force Majeure', regex: /\b(force majeure|act of god|beyond reasonable control|natural disaster)\b/i },
  { name: 'Notice Period', regex: /\b(\d+\s*(days?|weeks?|months?)('|\s+written)?\s+notice|notice period)\b/i },
  { name: 'Warranty and Guarantee', regex: /\b(warrant(y|ies)|guarantee|as-is|merchantability|fitness for a particular)\b/i },
];

function assessHeuristicRisk(name: string, text: string): { riskLevel: RiskLevel; reason: string; action: string } {
  const lower = text.toLowerCase();
  if (/unlimited liability|without limit|all losses whatsoever|solely liable for all/i.test(lower)) {
    return {
      riskLevel: 'CRITICAL RISK',
      reason: 'Language indicates potentially unlimited financial liability exposure.',
      action: 'Negotiate a liability cap (e.g., 12 months of fees paid) and exclude consequential damages.',
    };
  }
  if (name === 'Termination Clause' && /without notice|immediately without cause|at any time without prior/i.test(lower)) {
    return {
      riskLevel: 'HIGH RISK',
      reason: 'Allows unilateral termination without a reasonable notice period.',
      action: 'Request a mutual written notice period (e.g., 30 days) and cure period for breaches.',
    };
  }
  if (name === 'Non-Compete Clause' && /\b(2|3|4|5)\s*years?|worldwide|global|any business\b/i.test(lower)) {
    return {
      riskLevel: 'HIGH RISK',
      reason: 'Broad geographic, industry, or multi-year non-compete restriction.',
      action: 'Narrow scope, duration (typically ≤ 12 months), and geography where legally enforceable.',
    };
  }
  if (name === 'Penalty Clause' && /\b(penalty|forfeit|liquidated damages)\b/i.test(lower)) {
    return {
      riskLevel: 'MEDIUM RISK',
      reason: 'Contains financial penalty or liquidated damages language; verify proportionality.',
      action: 'Confirm the penalty reflects a reasonable estimate of actual loss and add a cap.',
    };
  }
  if (name === 'Renewal Clause' && /automatically renew|auto-renew/i.test(lower)) {
    return {
      riskLevel: 'MEDIUM RISK',
      reason: 'Auto-renewal provision may lock parties in if cancellation windows are missed.',
      action: 'Add a written renewal reminder requirement and shorten the opt-out notice window.',
    };
  }
  return {
    riskLevel: 'LOW RISK',
    reason: 'Extracted via rule-based scan; review wording in full legal context (AI offline).',
    action: 'Verify specific obligations, timelines, and reciprocity with legal counsel.',
  };
}

function heuristicExtractClauses(pages: ExtractedPage[]): ExtractedClause[] {
  const found = new Map<string, ExtractedClause>();
  for (const page of pages) {
    const paragraphs = page.text.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length >= 25);
    for (const para of paragraphs) {
      const secMatch = para.match(/^(?:Section\s+)?(\d+(?:\.\d+)*)[.)\s]/i);
      for (const pat of HEURISTIC_PATTERNS) {
        if (found.has(pat.name)) continue;
        if (pat.regex.test(para)) {
          const r = assessHeuristicRisk(pat.name, para);
          found.set(pat.name, {
            clauseName: pat.name,
            originalText: para.slice(0, 700),
            pageNumber: page.pageNumber,
            sectionNumber: secMatch && secMatch[1] ? secMatch[1] : '',
            explanation: `Relevant contract provision addressing ${pat.name.toLowerCase()}.`,
            potentialImpact:
              r.riskLevel === 'CRITICAL RISK'
                ? 'Severe financial or legal exposure if left uncapped.'
                : r.riskLevel === 'HIGH RISK'
                  ? 'Material one-sided obligation or operational risk.'
                  : r.riskLevel === 'MEDIUM RISK'
                    ? 'Potential cost, lock-in, or enforcement ambiguity.'
                    : 'Standard obligation; confirm details match expectations.',
            riskLevel: r.riskLevel,
            reason: r.reason,
            recommendedAction: r.action,
          });
        }
      }
    }
  }
  return Array.from(found.values());
}

/**
 * Extract the 15 target clauses from a contract, strictly grounded in the uploaded text
 * and verified back to exact page numbers.
 */
export async function extractContractClauses(
  pages: ExtractedPage[],
  contractType: string,
): Promise<ClauseExtractionResult> {
  const chunks = buildPageChunks(pages);
  const warnings: string[] = [];
  const collected: ExtractedClause[] = [];
  let modelUsed = 'unknown';

  const riskRank: Record<RiskLevel, number> = {
    'CRITICAL RISK': 4,
    'HIGH RISK': 3,
    'MEDIUM RISK': 2,
    'LOW RISK': 1,
    'NO IDENTIFIED RISK': 0,
  };

  for (let i = 0; i < chunks.length; i++) {
    const chunkPages = chunks[i]!;
    const chunkText = chunkPages.map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`).join('\n\n');

    const prompt = `You are an expert legal contract analyst reviewing a ${contractType}.
Extract ONLY clauses that ACTUALLY EXIST in the text below. DO NOT invent or fabricate clauses.

Target clause categories to look for:
${TARGET_CLAUSE_NAMES.map((n, idx) => `${idx + 1}. ${n}`).join('\n')}

Rules:
- Copy "originalText" verbatim from the provided contract text.
- Set "pageNumber" to the exact integer page number where the clause appears.
- Evaluate risk based on ACTUAL WORDING and fairness/exposure — do NOT label a clause risky solely because of its category.
- Allowed "riskLevel" values: "CRITICAL RISK", "HIGH RISK", "MEDIUM RISK", "LOW RISK", "NO IDENTIFIED RISK".

Contract excerpt (chunk ${i + 1}/${chunks.length}):
---
${chunkText}
---

Respond with ONLY valid JSON matching:
{
  "clauses": [
    {
      "clauseName": "One of the 15 target names",
      "originalText": "Verbatim excerpt from the contract",
      "pageNumber": 1,
      "sectionNumber": "e.g., 4.2 or empty string",
      "explanation": "Plain-English explanation of what this clause means",
      "potentialImpact": "Concrete financial, operational, or legal impact on the signing party",
      "riskLevel": "NO IDENTIFIED RISK",
      "reason": "Why this risk level fits the actual wording",
      "recommendedAction": "Concrete negotiation or review step"
    }
  ]
}`;

    const ai = await generateWithAiFallback(prompt, { preferJson: true });
    modelUsed = ai.modelUsed;
    warnings.push(...ai.warnings);

    const parsed = extractJsonFromText<{ clauses?: any[] }>(ai.text);
    if (parsed && Array.isArray(parsed.clauses)) {
      for (const raw of parsed.clauses) {
        const originalText = String(raw?.originalText || '').trim();
        const clauseName = String(raw?.clauseName || '').trim();
        if (!originalText || !clauseName) continue;

        const suggestedPage = Number.isFinite(Number(raw.pageNumber)) && Number(raw.pageNumber) > 0
          ? Number(raw.pageNumber)
          : chunkPages[0]?.pageNumber || 1;
        const verifiedPage = locateTextPage(originalText, pages, suggestedPage);

        collected.push({
          clauseName,
          originalText: originalText.slice(0, 1500),
          pageNumber: verifiedPage,
          sectionNumber: String(raw?.sectionNumber || '').trim(),
          explanation: String(raw?.explanation || '').trim(),
          potentialImpact: String(raw?.potentialImpact || '').trim(),
          riskLevel: normalizeRiskLevel(raw?.riskLevel),
          reason: String(raw?.reason || '').trim(),
          recommendedAction: String(raw?.recommendedAction || '').trim(),
        });
      }
    }
  }

  // Deduplicate by clauseName (keep most detailed / highest-risk version)
  const deduped = new Map<string, ExtractedClause>();
  for (const clause of collected) {
    const key = clause.clauseName.toLowerCase();
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, clause);
    } else if (
      riskRank[clause.riskLevel] > riskRank[prev.riskLevel] ||
      (riskRank[clause.riskLevel] === riskRank[prev.riskLevel] && clause.originalText.length > prev.originalText.length)
    ) {
      deduped.set(key, clause);
    }
  }

  let finalClauses = Array.from(deduped.values());
  if (finalClauses.length === 0 && pages.length > 0) {
    finalClauses = heuristicExtractClauses(pages);
    warnings.push('No clauses returned by AI; used rule-based clause extractor fallback.');
    if (modelUsed === 'heuristic-fallback') modelUsed = 'heuristic';
  }

  return { clauses: finalClauses, modelUsed, warnings: Array.from(new Set(warnings)) };
}
