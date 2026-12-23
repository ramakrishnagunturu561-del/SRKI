import type { ExtractedClause, RiskLevel } from './clauseExtractor.js';

export interface ClauseChange {
  clauseName: string;
  changeType: 'ADDED' | 'REMOVED' | 'MODIFIED' | 'UNCHANGED';
  riskShift: 'INCREASED' | 'REDUCED' | 'UNCHANGED' | 'NEW' | 'REMOVED';
  previousRiskLevel?: RiskLevel;
  newRiskLevel?: RiskLevel;
  previousText?: string;
  newText?: string;
  summary: string;
}

export interface ContractComparisonResult {
  versionA: { title: string; contractType: string; overallScore: number; overallCategory: string };
  versionB: { title: string; contractType: string; overallScore: number; overallCategory: string };
  scoreDelta: number; // positive = risk increased in B
  addedClauses: ClauseChange[];
  removedClauses: ClauseChange[];
  modifiedClauses: ClauseChange[];
  increasedRisks: ClauseChange[];
  reducedRisks: ClauseChange[];
  keyAreaChanges: {
    paymentTerms: string;
    terminationConditions: string;
    liabilityObligations: string;
  };
  overallSummary: string;
}

const RISK_ORDER: Record<RiskLevel, number> = {
  'NO IDENTIFIED RISK': 0,
  'LOW RISK': 1,
  'MEDIUM RISK': 2,
  'HIGH RISK': 3,
  'CRITICAL RISK': 4,
};

function normalizeText(s: string): string {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function summarizeAreaChange(changes: ClauseChange[], label: string): string {
  const match = changes.find((c) => c.clauseName.toLowerCase().includes(label.toLowerCase()));
  if (!match) return `No ${label.toLowerCase()} changes detected.`;
  return `${match.clauseName}: ${match.changeType}${match.riskShift !== 'UNCHANGED' ? ` (risk ${match.riskShift.toLowerCase()})` : ''} — ${match.summary}`;
}

/**
 * Compare two contract analyses (Version A -> Version B) deterministically.
 */
export function compareContractAnalyses(docA: any, docB: any): ContractComparisonResult {
  const clausesA: ExtractedClause[] = Array.isArray(docA?.clauses) ? docA.clauses : [];
  const clausesB: ExtractedClause[] = Array.isArray(docB?.clauses) ? docB.clauses : [];

  const mapA = new Map<string, ExtractedClause>();
  const mapB = new Map<string, ExtractedClause>();
  for (const c of clausesA) mapA.set(c.clauseName.toLowerCase(), c);
  for (const c of clausesB) mapB.set(c.clauseName.toLowerCase(), c);

  const addedClauses: ClauseChange[] = [];
  const removedClauses: ClauseChange[] = [];
  const modifiedClauses: ClauseChange[] = [];
  const increasedRisks: ClauseChange[] = [];
  const reducedRisks: ClauseChange[] = [];

  for (const [key, b] of mapB.entries()) {
    const a = mapA.get(key);
    if (!a) {
      const change: ClauseChange = {
        clauseName: b.clauseName,
        changeType: 'ADDED',
        riskShift: 'NEW',
        newRiskLevel: b.riskLevel,
        newText: b.originalText,
        summary: `Newly added in Version B (${b.riskLevel}).`,
      };
      addedClauses.push(change);
      if (RISK_ORDER[b.riskLevel] >= 2) {
        increasedRisks.push(change);
      }
      continue;
    }

    const textChanged = normalizeText(a.originalText) !== normalizeText(b.originalText);
    const rankA = RISK_ORDER[a.riskLevel] ?? 0;
    const rankB = RISK_ORDER[b.riskLevel] ?? 0;
    const riskShift: ClauseChange['riskShift'] =
      rankB > rankA ? 'INCREASED' : rankB < rankA ? 'REDUCED' : 'UNCHANGED';

    if (textChanged || riskShift !== 'UNCHANGED') {
      const change: ClauseChange = {
        clauseName: b.clauseName,
        changeType: 'MODIFIED',
        riskShift,
        previousRiskLevel: a.riskLevel,
        newRiskLevel: b.riskLevel,
        previousText: a.originalText,
        newText: b.originalText,
        summary:
          riskShift === 'INCREASED'
            ? `Modified wording raised risk from ${a.riskLevel} to ${b.riskLevel}.`
            : riskShift === 'REDUCED'
              ? `Modified wording lowered risk from ${a.riskLevel} to ${b.riskLevel}.`
              : `Clause wording was updated; risk level remained ${b.riskLevel}.`,
      };
      modifiedClauses.push(change);
      if (riskShift === 'INCREASED') increasedRisks.push(change);
      else if (riskShift === 'REDUCED') reducedRisks.push(change);
    }
  }

  for (const [key, a] of mapA.entries()) {
    if (!mapB.has(key)) {
      const change: ClauseChange = {
        clauseName: a.clauseName,
        changeType: 'REMOVED',
        riskShift: 'REMOVED',
        previousRiskLevel: a.riskLevel,
        previousText: a.originalText,
        summary: `Removed from Version B (previously ${a.riskLevel}).`,
      };
      removedClauses.push(change);
      if (RISK_ORDER[a.riskLevel] >= 2) {
        reducedRisks.push(change);
      }
    }
  }

  const allChanges = [...addedClauses, ...removedClauses, ...modifiedClauses];
  const scoreA = Number(docA?.riskScore?.overallScore ?? 0);
  const scoreB = Number(docB?.riskScore?.overallScore ?? 0);
  const scoreDelta = scoreB - scoreA;

  const overallSummary =
    allChanges.length === 0
      ? 'No substantive clause differences were detected between the two versions.'
      : `Detected ${addedClauses.length} added, ${removedClauses.length} removed, and ${modifiedClauses.length} modified clause(s). Overall risk score changed by ${scoreDelta >= 0 ? '+' : ''}${scoreDelta} points (${scoreA} → ${scoreB}).`;

  return {
    versionA: {
      title: docA?.title || 'Version A',
      contractType: docA?.contractType || 'Unknown',
      overallScore: scoreA,
      overallCategory: docA?.riskScore?.overallCategory || 'UNKNOWN',
    },
    versionB: {
      title: docB?.title || 'Version B',
      contractType: docB?.contractType || 'Unknown',
      overallScore: scoreB,
      overallCategory: docB?.riskScore?.overallCategory || 'UNKNOWN',
    },
    scoreDelta,
    addedClauses,
    removedClauses,
    modifiedClauses,
    increasedRisks,
    reducedRisks,
    keyAreaChanges: {
      paymentTerms: summarizeAreaChange(allChanges, 'payment'),
      terminationConditions: summarizeAreaChange(allChanges, 'termination'),
      liabilityObligations: summarizeAreaChange(allChanges, 'liability'),
    },
    overallSummary,
  };
}
