import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { calculateContractRiskScore } from '../backend/src/services/riskScoring.js';
import { detectMissingClauses } from '../backend/src/services/missingClauseDetector.js';
import { compareContractAnalyses } from '../backend/src/services/contractComparison.js';
import { extractJsonFromText } from '../backend/src/utils/aiClient.js';
import { locateTextPage } from '../backend/src/utils/pageExtractor.js';
import { resolveSafePath, sanitizePathSegment, signAuthToken, verifyAuthToken } from '../backend/src/utils/security.js';
import { runContractAnalysisPipeline } from '../backend/src/services/contractOrchestrator.js';
import { generateAnnotatedContractPdf, generateRiskReportPdf } from '../backend/src/services/contractReportGenerator.js';

async function main() {
  console.log('=== Aurora.ai GAI-47 Contract Engine Verification ===\n');

  // 1. JSON extraction
  const parsed = extractJsonFromText('```json\n{"ok": true, "n": 3}\n```');
  assert.deepEqual(parsed, { ok: true, n: 3 });
  console.log('✅ extractJsonFromText');

  // 2. Security helpers
  assert.equal(sanitizePathSegment('../../etc/passwd'), 'passwd');
  const safeBase = path.resolve(os.tmpdir(), 'aurora-safe-check');
  assert.equal(resolveSafePath(safeBase, '../secret.txt'), path.join(safeBase, 'secret.txt'));
  const token = signAuthToken({ id: 'u1', email: 'test@aurora.ai', name: 'Test' });
  const verified = verifyAuthToken(token);
  assert.equal(verified?.email, 'test@aurora.ai');
  assert.equal(verifyAuthToken(token + 'x'), null);
  console.log('✅ security helpers (path sanitization + HMAC auth token)');

  // 3. Page locator
  const samplePages = [
    { pageNumber: 1, text: 'SERVICE AGREEMENT\nPayment terms are Net 30 days from invoice receipt.' },
    { pageNumber: 2, text: 'LIABILITY\nProvider shall have unlimited liability for all losses whatsoever.' },
  ];
  assert.equal(locateTextPage('unlimited liability for all losses', samplePages, 1), 2);
  console.log('✅ locateTextPage');

  // 4. End-to-end pipeline with sample Employment Agreement (offline heuristic fallback)
  process.env.SKIP_GEMINI = 'true';

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurora-test-'));
  const contractAFile = path.join(tmpDir, 'service_agreement_v1.txt');
  const contractBFile = path.join(tmpDir, 'service_agreement_v2.txt');

  await fs.writeFile(
    contractAFile,
    [
      'MASTER SERVICE AGREEMENT',
      '',
      'Section 1. Payment Terms',
      'Client shall pay all invoices within Net 30 days of receipt.',
      '',
      'Section 2. Termination Clause',
      'Company may terminate this Agreement immediately without notice and without cause at any time.',
      '',
      'Section 3. Liability Clause',
      'Vendor accepts unlimited liability for all losses whatsoever arising under this Agreement.',
      '',
      'Section 4. Confidentiality Clause',
      'Both parties shall keep proprietary information strictly confidential.',
    ].join('\n'),
  );

  await fs.writeFile(
    contractBFile,
    [
      'MASTER SERVICE AGREEMENT',
      '',
      'Section 1. Payment Terms',
      'Client shall pay all invoices within Net 45 days of receipt.',
      '',
      'Section 2. Termination Clause',
      'Either party may terminate this Agreement with 30 days written notice.',
      '',
      'Section 3. Liability Clause',
      'Aggregate liability of either party shall be capped at 12 months of fees paid.',
      '',
      'Section 4. Confidentiality Clause',
      'Both parties shall keep proprietary information strictly confidential for 3 years.',
      '',
      'Section 5. Dispute Resolution',
      'All disputes shall be resolved via binding arbitration in Hyderabad.',
    ].join('\n'),
  );

  const analysisA = await runContractAnalysisPipeline(contractAFile, 'service_agreement_v1.txt', 'v1.txt', 500);
  const analysisB = await runContractAnalysisPipeline(contractBFile, 'service_agreement_v2.txt', 'v2.txt', 600);

  assert.equal(analysisA.isContract, true);
  assert.ok(analysisA.clauses.length >= 3, 'Expected >=3 clauses extracted');
  assert.ok(analysisA.riskScore.overallScore >= 0 && analysisA.riskScore.overallScore <= 100);
  assert.ok(analysisA.riskScore.overallScore > analysisB.riskScore.overallScore, 'V1 with unlimited liability should score higher risk than V2');
  console.log(`✅ Pipeline V1: type=${analysisA.contractType}, clauses=${analysisA.clauses.length}, score=${analysisA.riskScore.overallScore}/100 (${analysisA.riskScore.overallCategory})`);
  console.log(`✅ Pipeline V2: type=${analysisB.contractType}, clauses=${analysisB.clauses.length}, score=${analysisB.riskScore.overallScore}/100 (${analysisB.riskScore.overallCategory})`);

  // 5. Missing clause detector contract-type awareness
  const ndaMissing = detectMissingClauses([], 'This is a non-disclosure agreement.', 'Non-Disclosure Agreement (NDA)');
  const ipItem = ndaMissing.find((m) => m.clauseName === 'Intellectual Property Rights');
  assert.equal(ipItem?.status, 'NOT_NECESSARY', 'IP rights should be NOT_NECESSARY for standard NDA');
  console.log('✅ detectMissingClauses (contract-type aware)');

  // 6. Risk scoring determinism
  const score1 = calculateContractRiskScore(analysisA.clauses, analysisA.risks, analysisA.missingClauses, analysisA.protectiveClauses);
  const score2 = calculateContractRiskScore(analysisA.clauses, analysisA.risks, analysisA.missingClauses, analysisA.protectiveClauses);
  assert.deepEqual(score1, score2);
  console.log('✅ calculateContractRiskScore (deterministic, no Math.random)');

  // 7. Contract comparison
  const cmp = compareContractAnalyses(analysisA, analysisB);
  assert.ok(cmp.scoreDelta < 0, 'Risk score should decrease from V1 to V2');
  assert.ok(cmp.addedClauses.length >= 1, 'Dispute Resolution should be detected as added');
  console.log(`✅ compareContractAnalyses (delta=${cmp.scoreDelta}, added=${cmp.addedClauses.length}, modified=${cmp.modifiedClauses.length})`);

  // 8. PDF Generation (Risk Report + Annotated Contract)
  const reportPdf = await generateRiskReportPdf(analysisA);
  const annotatedPdf = await generateAnnotatedContractPdf(analysisA);
  assert.equal(reportPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.equal(annotatedPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  console.log(`✅ generateRiskReportPdf (${reportPdf.length} bytes) & generateAnnotatedContractPdf (${annotatedPdf.length} bytes)`);

  await fs.rm(tmpDir, { recursive: true, force: true });
  console.log('\n🎉 ALL CONTRACT ENGINE VERIFICATION TESTS PASSED!');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
