import type { ExtractedClause } from './clauseExtractor.js';

export type MissingClauseStatus = 'MISSING' | 'UNCLEAR' | 'NOT_NECESSARY';
export type ClauseImportance = 'ESSENTIAL' | 'RECOMMENDED' | 'OPTIONAL';

export interface MissingClauseItem {
  clauseName: string;
  status: MissingClauseStatus;
  importance: ClauseImportance;
  explanation: string;
  recommendedAddition: string;
}

interface RequirementRule {
  clauseName: string;
  importance: ClauseImportance;
  reason: string;
  recommendedAddition: string;
  /** Keywords that indicate vague/partial coverage in text even if clause extractor missed it */
  hintRegex: RegExp;
  /** Contract types where this clause is NOT necessary */
  notNecessaryFor?: string[];
}

const RULES: RequirementRule[] = [
  {
    clauseName: 'Termination Clause',
    importance: 'ESSENTIAL',
    reason: 'Without a clear termination procedure, parties may be unable to exit a failing agreement cleanly or recover fees.',
    recommendedAddition: 'Add mutual termination for cause (with cure period) and convenience (with reasonable written notice).',
    hintRegex: /\b(terminat|cancel|expire|exit)\b/i,
  },
  {
    clauseName: 'Notice Period',
    importance: 'RECOMMENDED',
    reason: 'An explicit written notice period prevents sudden termination or renewal surprises.',
    recommendedAddition: 'Specify exact written notice duration (e.g., 30 days) and valid delivery method.',
    hintRegex: /\b(\d+\s*(days?|weeks?|months?)\s*(prior|written)?\s*notice)\b/i,
  },
  {
    clauseName: 'Payment Terms',
    importance: 'ESSENTIAL',
    reason: 'Missing payment amounts, schedules, or deadlines frequently lead to billing disputes.',
    recommendedAddition: 'State fee amounts, invoicing cadence, payment deadline (e.g., Net 30), and late-fee rules.',
    hintRegex: /\b(payment|invoice|fee|compensation|rent|salary)\b/i,
    notNecessaryFor: ['Non-Disclosure Agreement (NDA)'],
  },
  {
    clauseName: 'Confidentiality Clause',
    importance: 'ESSENTIAL',
    reason: 'Protects sensitive commercial, technical, and personal information shared between parties.',
    recommendedAddition: 'Define confidential information, exclusions, permitted disclosures, and survival duration (e.g., 2–5 years).',
    hintRegex: /\b(confidential|non-disclosure|proprietary)\b/i,
  },
  {
    clauseName: 'Liability Clause',
    importance: 'ESSENTIAL',
    reason: 'Without a limitation of liability clause, either party could face uncapped direct or consequential damages.',
    recommendedAddition: 'Include a mutual cap on aggregate liability and exclude indirect or consequential damages where appropriate.',
    hintRegex: /\b(liability|damages|cap|aggregate)\b/i,
  },
  {
    clauseName: 'Dispute Resolution',
    importance: 'ESSENTIAL',
    reason: 'Lack of a dispute resolution mechanism increases the cost and unpredictability of resolving disagreements.',
    recommendedAddition: 'Add a tiered process (good-faith negotiation → mediation → arbitration or courts) with a chosen venue.',
    hintRegex: /\b(dispute|arbitration|mediation|jurisdiction|litigation)\b/i,
  },
  {
    clauseName: 'Governing Law',
    importance: 'RECOMMENDED',
    reason: 'Clarifies which jurisdiction’s laws interpret and enforce the agreement.',
    recommendedAddition: 'Name the specific state or country whose laws govern this agreement.',
    hintRegex: /\b(governing law|laws of|construed in accordance)\b/i,
  },
  {
    clauseName: 'Intellectual Property Rights',
    importance: 'ESSENTIAL',
    reason: 'Unclear IP ownership can leave deliverables, inventions, or pre-existing work open to ownership disputes.',
    recommendedAddition: 'Explicitly separate background IP from newly created work-product IP and define license/assignment rights.',
    hintRegex: /\b(intellectual property|copyright|patent|trademark|work product)\b/i,
    notNecessaryFor: ['Rental Agreement', 'Non-Disclosure Agreement (NDA)'],
  },
  {
    clauseName: 'Indemnification Clause',
    importance: 'RECOMMENDED',
    reason: 'Allocates responsibility if a third party brings a claim caused by one party’s breach or negligence.',
    recommendedAddition: 'Add balanced, mutual indemnification tied to third-party claims with prompt notice and defense control.',
    hintRegex: /\b(indemnif|hold harmless)\b/i,
    notNecessaryFor: ['Rental Agreement'],
  },
  {
    clauseName: 'Data Protection Clause',
    importance: 'RECOMMENDED',
    reason: 'Important whenever personal or customer data is collected, stored, or processed.',
    recommendedAddition: 'Specify security safeguards, breach notification timelines, and compliance with applicable privacy laws.',
    hintRegex: /\b(personal data|privacy|gdpr|data protection|data security)\b/i,
    notNecessaryFor: ['Rental Agreement'],
  },
  {
    clauseName: 'Force Majeure',
    importance: 'OPTIONAL',
    reason: 'Excuses delayed performance caused by extraordinary events outside either party’s control.',
    recommendedAddition: 'Add a mutual force majeure clause with notice requirements and a right to terminate after extended delay.',
    hintRegex: /\b(force majeure|act of god|beyond reasonable control)\b/i,
    notNecessaryFor: ['Non-Disclosure Agreement (NDA)'],
  },
  {
    clauseName: 'Warranty and Guarantee',
    importance: 'OPTIONAL',
    reason: 'Sets clear quality, performance, or compliance expectations for delivered goods or services.',
    recommendedAddition: 'Define specific warranties and remedies if deliverables fail to conform.',
    hintRegex: /\b(warrant|guarantee)\b/i,
    notNecessaryFor: ['Non-Disclosure Agreement (NDA)', 'Employment Agreement'],
  },
];

/**
 * Contract-type-aware missing clause detector.
 * Clearly distinguishes MISSING vs. UNCLEAR vs. NOT_NECESSARY.
 */
export function detectMissingClauses(
  clauses: ExtractedClause[],
  fullText: string,
  contractType: string,
): MissingClauseItem[] {
  const presentNames = new Set(clauses.map((c) => c.clauseName.toLowerCase()));
  const results: MissingClauseItem[] = [];

  for (const rule of RULES) {
    const isPresent = presentNames.has(rule.clauseName.toLowerCase());
    if (isPresent) {
      // Special check: confidentiality without duration or payment without deadline
      const matched = clauses.find((c) => c.clauseName.toLowerCase() === rule.clauseName.toLowerCase());
      if (matched && rule.clauseName === 'Confidentiality Clause') {
        const hasDuration = /\b(\d+\s*(year|month)|perpetu|indefinit|surviv)/i.test(matched.originalText);
        if (!hasDuration) {
          results.push({
            clauseName: 'Confidentiality Duration',
            status: 'UNCLEAR',
            importance: 'RECOMMENDED',
            explanation: 'Confidentiality clause was found, but its survival period/expiry duration is not clearly stated.',
            recommendedAddition: 'State how long confidentiality obligations survive after termination (e.g., 2–5 years).',
          });
        }
      }
      if (matched && rule.clauseName === 'Payment Terms') {
        const hasDeadline = /\b(net\s*\d+|within\s*\d+\s*days?|due\s*(on|by)|monthly|bi-?weekly|upon receipt)/i.test(matched.originalText);
        if (!hasDeadline) {
          results.push({
            clauseName: 'Payment Deadline',
            status: 'UNCLEAR',
            importance: 'ESSENTIAL',
            explanation: 'Payment terms were detected, but an explicit payment due date or schedule is unclear.',
            recommendedAddition: 'Specify exact invoice due dates (e.g., within 30 days of invoice receipt).',
          });
        }
      }
      continue;
    }

    if (rule.notNecessaryFor?.includes(contractType)) {
      results.push({
        clauseName: rule.clauseName,
        status: 'NOT_NECESSARY',
        importance: 'OPTIONAL',
        explanation: `Typically not required for a standard ${contractType}.`,
        recommendedAddition: 'Add only if the specific transaction involves this obligation.',
      });
      continue;
    }

    const hintedInText = rule.hintRegex.test(fullText);
    results.push({
      clauseName: rule.clauseName,
      status: hintedInText ? 'UNCLEAR' : 'MISSING',
      importance: rule.importance,
      explanation: hintedInText
        ? `Brief references related to ${rule.clauseName} appear in the document, but a clear standalone provision could not be extracted. ${rule.reason}`
        : `${rule.clauseName} was not found in this ${contractType}. ${rule.reason}`,
      recommendedAddition: rule.recommendedAddition,
    });
  }

  return results;
}
