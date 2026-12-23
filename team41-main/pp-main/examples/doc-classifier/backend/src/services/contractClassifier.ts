import { extractJsonFromText, generateWithAiFallback } from '../utils/aiClient.js';

export const CONTRACT_TYPES = [
  'Employment Agreement',
  'Business Contract',
  'Rental Agreement',
  'Service Agreement',
  'Partnership Agreement',
  'Non-Disclosure Agreement (NDA)',
  'Vendor Agreement',
  'Legal Document',
  'Not a Contract',
] as const;

export type ContractType = (typeof CONTRACT_TYPES)[number];

export interface ContractClassification {
  isContract: boolean;
  contractType: ContractType;
  confidence: number;
  reason: string;
  modelUsed: string;
  warnings: string[];
}

function heuristicClassify(text: string): Omit<ContractClassification, 'modelUsed' | 'warnings'> {
  const lower = text.toLowerCase();
  const hasLegalTerms =
    /\b(agreement|contract|parties|whereas|hereinafter|obligations|termination|governing law|liability|witnesseth)\b/i.test(lower);

  if (!hasLegalTerms) {
    return {
      isContract: false,
      contractType: 'Not a Contract',
      confidence: 65,
      reason: 'Document does not contain standard contractual phrasing or party obligations.',
    };
  }
  if (/\b(non-disclosure|confidential information|receiving party|disclosing party|nda)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Non-Disclosure Agreement (NDA)', confidence: 82, reason: 'Matched NDA confidentiality terms.' };
  }
  if (/\b(employer|employee|salary|compensation|probation|employment)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Employment Agreement', confidence: 82, reason: 'Matched employment terms and compensation clauses.' };
  }
  if (/\b(landlord|tenant|lease|rent|premises|security deposit|lessor|lessee)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Rental Agreement', confidence: 82, reason: 'Matched lease/rental property terms.' };
  }
  if (/\b(partner|partnership|capital contribution|profit sharing|joint venture)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Partnership Agreement', confidence: 78, reason: 'Matched partnership governance terms.' };
  }
  if (/\b(vendor|supplier|purchase order|goods|delivery schedule|procurement)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Vendor Agreement', confidence: 78, reason: 'Matched vendor/supplier procurement terms.' };
  }
  if (/\b(services|statement of work|sow|deliverables|service provider|client|sla)\b/i.test(lower)) {
    return { isContract: true, contractType: 'Service Agreement', confidence: 80, reason: 'Matched service delivery and SOW terminology.' };
  }
  return {
    isContract: true,
    contractType: 'Business Contract',
    confidence: 70,
    reason: 'Matched general commercial contract obligations.',
  };
}

/**
 * Determine whether the uploaded document is a contract and identify its specific type.
 */
export async function classifyContract(fullText: string): Promise<ContractClassification> {
  const sample = fullText.slice(0, 6000);
  const prompt = `You are a legal document classification specialist.
Determine whether the following document is a contract/legal agreement, and classify it into EXACTLY ONE of:
${CONTRACT_TYPES.map((t) => `- ${t}`).join('\n')}

Document excerpt:
---
${sample}
---

Respond with ONLY valid JSON (no markdown, no explanation):
{
  "isContract": true,
  "contractType": "one of the exact labels above",
  "confidence": 0,
  "reason": "1-2 sentence explanation grounded in the text"
}`;

  const ai = await generateWithAiFallback(prompt, { preferJson: true });
  const parsed = extractJsonFromText<any>(ai.text);

  if (parsed && typeof parsed.isContract === 'boolean' && typeof parsed.contractType === 'string') {
    const matched = CONTRACT_TYPES.find((t) => t.toLowerCase() === parsed.contractType.trim().toLowerCase());
    return {
      isContract: parsed.isContract,
      contractType: matched || (parsed.isContract ? 'Legal Document' : 'Not a Contract'),
      confidence: Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 70))),
      reason: String(parsed.reason || 'Classified based on document structure and legal obligations.'),
      modelUsed: ai.modelUsed,
      warnings: ai.warnings,
    };
  }

  const h = heuristicClassify(fullText);
  return {
    ...h,
    modelUsed: ai.modelUsed === 'heuristic-fallback' ? 'heuristic' : ai.modelUsed,
    warnings: [...ai.warnings, 'Used heuristic contract classifier fallback because AI output could not be parsed.'],
  };
}
