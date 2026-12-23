import { extractJsonFromText, generateWithAiFallback } from '../utils/aiClient.js';
import { locateTextPage, type ExtractedPage } from '../utils/pageExtractor.js';
import { normalizeRiskLevel, type ExtractedClause, type RiskLevel } from './clauseExtractor.js';

export interface RiskFinding {
  title: string;
  originalStatement: string;
  severity: RiskLevel;
  explanation: string;
  potentialImpact: string;
  suggestedImprovement: string;
  pageNumber: number;
  clauseReference: string;
}

export interface RiskAnalysisResult {
  risks: RiskFinding[];
  protectiveClauses: string[];
  executiveSummary: string;
  modelUsed: string;
  warnings: string[];
}

function heuristicRiskAnalysis(clauses: ExtractedClause[]): Omit<RiskAnalysisResult, 'modelUsed' | 'warnings'> {
  const risks: RiskFinding[] = [];
  const protective: string[] = [];

  for (const c of clauses) {
    if (c.riskLevel === 'NO IDENTIFIED RISK' || c.riskLevel === 'LOW RISK') {
      if (c.clauseName === 'Force Majeure' || c.clauseName === 'Dispute Resolution' || c.clauseName === 'Data Protection Clause' || c.clauseName === 'Warranty and Guarantee') {
        protective.push(`${c.clauseName} (p. ${c.pageNumber}): Provides baseline legal protection.`);
      }
      if (c.riskLevel === 'LOW RISK') {
        risks.push({
          title: `Review ${c.clauseName}`,
          originalStatement: c.originalText.slice(0, 400),
          severity: 'LOW RISK',
          explanation: c.reason || c.explanation,
          potentialImpact: 'Minor ambiguity or standard obligation requiring confirmation.',
          suggestedImprovement: c.recommendedAction || 'Verify wording aligns with your intended terms.',
          pageNumber: c.pageNumber,
          clauseReference: c.sectionNumber ? `${c.clauseName} (§${c.sectionNumber})` : c.clauseName,
        });
      }
      continue;
    }

    risks.push({
      title: `${c.riskLevel === 'CRITICAL RISK' ? 'Critical' : c.riskLevel === 'HIGH RISK' ? 'High' : 'Moderate'} Risk in ${c.clauseName}`,
      originalStatement: c.originalText.slice(0, 450),
      severity: c.riskLevel,
      explanation: c.reason || c.explanation,
      potentialImpact:
        c.riskLevel === 'CRITICAL RISK'
          ? 'Could create severe, potentially uncapped financial or legal exposure.'
          : c.riskLevel === 'HIGH RISK'
            ? 'Could create significant one-sided liability or operational disruption.'
            : 'May introduce avoidable cost, lock-in, or enforcement ambiguity.',
      suggestedImprovement: c.recommendedAction || 'Negotiate clearer, balanced, and capped terms.',
      pageNumber: c.pageNumber,
      clauseReference: c.sectionNumber ? `${c.clauseName} (§${c.sectionNumber})` : c.clauseName,
    });
  }

  return {
    risks,
    protectiveClauses: protective,
    executiveSummary:
      clauses.length > 0
        ? `Extracted ${clauses.length} key clause(s) with ${risks.filter((r) => r.severity === 'CRITICAL RISK' || r.severity === 'HIGH RISK').length} high/critical risk finding(s). Review flagged items carefully before signing.`
        : 'Limited contractual provisions were detected in the extracted text.',
  };
}

/**
 * Perform contextual risk detection grounded in the actual extracted clauses and contract pages.
 */
export async function analyzeContractRisks(
  clauses: ExtractedClause[],
  pages: ExtractedPage[],
  contractType: string,
): Promise<RiskAnalysisResult> {
  if (clauses.length === 0) {
    return {
      risks: [],
      protectiveClauses: [],
      executiveSummary: 'No structured contract clauses were extracted from this document.',
      modelUsed: 'none',
      warnings: [],
    };
  }

  const clausesDigest = clauses
    .map(
      (c, i) =>
        `[${i + 1}] ${c.clauseName} (Page ${c.pageNumber}${c.sectionNumber ? `, §${c.sectionNumber}` : ''}) [Initial level: ${c.riskLevel}]\n"${c.originalText.slice(0, 1200)}"`,
    )
    .join('\n\n');

  const prompt = `You are a senior contract risk attorney reviewing a ${contractType}.
Analyze the ACTUAL WORDING of the extracted clauses below. Do NOT automatically treat a clause as risky just because of its category — evaluate reciprocity, caps, notice periods, ambiguity, penalties, IP ownership, and legal exposure.

Extracted Clauses:
---
${clausesDigest}
---

Respond with ONLY valid JSON matching:
{
  "executiveSummary": "2-4 clear sentences summarizing the contract, its balance, and key risk areas.",
  "protectiveClauses": ["Short descriptions of balanced or protective clauses present in the contract"],
  "risks": [
    {
      "title": "Concise specific risk title",
      "originalStatement": "Verbatim quote from the clause",
      "severity": "CRITICAL RISK | HIGH RISK | MEDIUM RISK | LOW RISK | NO IDENTIFIED RISK",
      "explanation": "Why this exact wording poses a risk or is acceptable",
      "potentialImpact": "Concrete financial, operational, or legal impact",
      "suggestedImprovement": "Actionable redline or negotiation recommendation",
      "pageNumber": 1,
      "clauseReference": "e.g., Liability Clause (§8.1)"
    }
  ]
}`;

  const ai = await generateWithAiFallback(prompt, { preferJson: true });
  const parsed = extractJsonFromText<any>(ai.text);

  if (parsed && Array.isArray(parsed.risks)) {
    const risks: RiskFinding[] = parsed.risks
      .filter((r: any) => r && (r.title || r.originalStatement))
      .map((r: any) => {
        const statement = String(r.originalStatement || '').trim();
        const fallbackPage = Number.isFinite(Number(r.pageNumber)) && Number(r.pageNumber) > 0 ? Number(r.pageNumber) : 1;
        return {
          title: String(r.title || 'Identified Risk').trim(),
          originalStatement: statement.slice(0, 900),
          severity: normalizeRiskLevel(r.severity),
          explanation: String(r.explanation || '').trim(),
          potentialImpact: String(r.potentialImpact || '').trim(),
          suggestedImprovement: String(r.suggestedImprovement || '').trim(),
          pageNumber: locateTextPage(statement, pages, fallbackPage),
          clauseReference: String(r.clauseReference || '').trim(),
        };
      });

    return {
      risks,
      protectiveClauses: Array.isArray(parsed.protectiveClauses)
        ? parsed.protectiveClauses.map((p: any) => String(p).trim()).filter(Boolean)
        : [],
      executiveSummary: String(parsed.executiveSummary || '').trim() || `Analyzed ${clauses.length} clauses with ${risks.length} risk finding(s).`,
      modelUsed: ai.modelUsed,
      warnings: ai.warnings,
    };
  }

  const h = heuristicRiskAnalysis(clauses);
  return {
    ...h,
    modelUsed: ai.modelUsed === 'heuristic-fallback' ? 'heuristic' : ai.modelUsed,
    warnings: [...ai.warnings, 'Used rule-based risk analysis fallback because AI output could not be parsed.'],
  };
}
