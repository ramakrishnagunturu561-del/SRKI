import type { ExtractedClause } from './clauseExtractor.js';
import type { RiskFinding } from './contractRiskAnalyzer.js';
import type { MissingClauseItem } from './missingClauseDetector.js';

export interface RiskScoreBreakdown {
  overallScore: number; // 0 (lowest risk) to 100 (highest risk)
  overallCategory: 'CRITICAL RISK' | 'HIGH RISK' | 'MEDIUM RISK' | 'LOW RISK' | 'NO IDENTIFIED RISK';
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  noRiskCount: number;
  missingEssentialCount: number;
  unclearCount: number;
  protectiveCount: number;
  severityPoints: number;
  missingPenalty: number;
  protectiveOffset: number;
  formulaExplanation: string;
  exposureSummary: string;
}

const SEVERITY_WEIGHT: Record<string, number> = {
  'CRITICAL RISK': 22,
  'HIGH RISK': 13,
  'MEDIUM RISK': 6,
  'LOW RISK': 2,
  'NO IDENTIFIED RISK': 0,
};

function clauseImportanceMultiplier(ref: string): number {
  const r = ref.toLowerCase();
  if (/liability|indemnif|intellectual property|termination|non-compete/.test(r)) return 1.25;
  if (/payment|confidential|penalty|dispute|data protection/.test(r)) return 1.1;
  return 1.0;
}

/**
 * Deterministic, transparent 0-100 Contract Risk Score calculator.
 * Never uses Math.random() or fabricated values.
 *
 * Formula:
 *   raw = Σ(severityWeight × importanceMultiplier) + (missingEssential × 8) + (unclearEssential × 4) - min(12, protectiveCount × 2)
 *   overallScore = clamp(round(raw), 0, 100)
 */
export function calculateContractRiskScore(
  clauses: ExtractedClause[],
  risks: RiskFinding[],
  missingClauses: MissingClauseItem[],
  protectiveClauses: string[],
): RiskScoreBreakdown {
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let noRiskCount = 0;

  let severityPoints = 0;
  for (const r of risks) {
    const base = SEVERITY_WEIGHT[r.severity] ?? 0;
    const mult = clauseImportanceMultiplier(r.clauseReference || r.title);
    severityPoints += base * mult;

    if (r.severity === 'CRITICAL RISK') criticalCount++;
    else if (r.severity === 'HIGH RISK') highCount++;
    else if (r.severity === 'MEDIUM RISK') mediumCount++;
    else if (r.severity === 'LOW RISK') lowCount++;
    else noRiskCount++;
  }

  // Also count clauses marked NO IDENTIFIED RISK that have no separate risk entry
  if (risks.length === 0) {
    for (const c of clauses) {
      if (c.riskLevel === 'NO IDENTIFIED RISK') noRiskCount++;
    }
  } else {
    const clauseNoRisk = clauses.filter((c) => c.riskLevel === 'NO IDENTIFIED RISK').length;
    noRiskCount = Math.max(noRiskCount, clauseNoRisk);
  }

  const missingEssentialCount = missingClauses.filter(
    (m) => m.status === 'MISSING' && m.importance === 'ESSENTIAL',
  ).length;
  const unclearEssentialCount = missingClauses.filter(
    (m) => m.status === 'UNCLEAR' && m.importance === 'ESSENTIAL',
  ).length;
  const unclearCount = missingClauses.filter((m) => m.status === 'UNCLEAR').length;

  const missingPenalty = missingEssentialCount * 8 + unclearEssentialCount * 4;
  const protectiveCount = protectiveClauses.length;
  const protectiveOffset = Math.min(12, protectiveCount * 2);

  const rawScore = severityPoints + missingPenalty - protectiveOffset;
  const overallScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let overallCategory: RiskScoreBreakdown['overallCategory'] = 'NO IDENTIFIED RISK';
  if (overallScore >= 75 || criticalCount >= 2) overallCategory = 'CRITICAL RISK';
  else if (overallScore >= 50 || criticalCount >= 1) overallCategory = 'HIGH RISK';
  else if (overallScore >= 25) overallCategory = 'MEDIUM RISK';
  else if (overallScore >= 8) overallCategory = 'LOW RISK';

  const exposureSummary =
    overallCategory === 'CRITICAL RISK'
      ? 'Severe legal or financial exposure detected. Do not sign without legal review and redlining critical clauses.'
      : overallCategory === 'HIGH RISK'
        ? 'Significant risks or missing protections detected. Strongly recommend negotiating flagged terms before signing.'
        : overallCategory === 'MEDIUM RISK'
          ? 'Moderate areas of concern or ambiguity identified. Targeted clarification is advisable.'
          : overallCategory === 'LOW RISK'
            ? 'Minor review items detected. This AI score does not guarantee the contract is completely risk-free.'
            : 'No significant risks were identified in the extracted provisions. Always verify complete document with legal counsel.';

  return {
    overallScore,
    overallCategory,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    noRiskCount,
    missingEssentialCount,
    unclearCount,
    protectiveCount,
    severityPoints: Math.round(severityPoints * 10) / 10,
    missingPenalty,
    protectiveOffset,
    formulaExplanation:
      'Score = clamp(round(Σ(SeverityWeight × ClauseImportance) + MissingEssential×8 + UnclearEssential×4 − min(12, Protective×2)), 0, 100). Weights: Critical=22, High=13, Medium=6, Low=2.',
    exposureSummary,
  };
}
