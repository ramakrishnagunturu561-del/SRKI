import PDFDocument from 'pdfkit';

const COLORS = {
  brand: '#4A72FF',
  brandDark: '#1B2559',
  purple: '#865CFA',
  text: '#2B3674',
  muted: '#64748B',
  border: '#E2E8F0',
  bgLight: '#F8FAFC',
  critical: '#DC2626',
  high: '#EF4444',
  medium: '#F59E0B',
  low: '#CA8A04',
  safe: '#10B981',
  highlightRed: '#FEE2E2',
  highlightOrange: '#FFEDD5',
  highlightYellow: '#FEF9C3',
  highlightGreen: '#DCFCE7',
};

function severityColor(severity: string): string {
  const s = (severity || '').toUpperCase();
  if (s.includes('CRITICAL')) return COLORS.critical;
  if (s.includes('HIGH')) return COLORS.high;
  if (s.includes('MEDIUM')) return COLORS.medium;
  if (s.includes('LOW')) return COLORS.low;
  return COLORS.safe;
}

function highlightBgColor(severity: string): string {
  const s = (severity || '').toUpperCase();
  if (s.includes('CRITICAL') || s.includes('HIGH')) return COLORS.highlightRed;
  if (s.includes('MEDIUM')) return COLORS.highlightOrange;
  if (s.includes('LOW')) return COLORS.highlightYellow;
  return COLORS.highlightGreen;
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number) {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

function pdfToBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

function addPageFooters(doc: PDFKit.PDFDocument, label: string) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fontSize(8).fillColor(COLORS.muted);
    doc.text(
      `Aurora.ai — ${label}  |  Page ${i + 1} of ${range.count}  |  Informational AI analysis, not legal advice.`,
      48,
      doc.page.height - 32,
      { align: 'center', width: doc.page.width - 96 },
    );
  }
}

/**
 * Generate the professional downloadable Contract Risk Assessment PDF report.
 */
export async function generateRiskReportPdf(analysis: any): Promise<Buffer> {
  const score = analysis.riskScore || {};
  const clauses: any[] = Array.isArray(analysis.clauses) ? analysis.clauses : [];
  const risks: any[] = Array.isArray(analysis.risks) ? analysis.risks : [];
  const missing: any[] = Array.isArray(analysis.missingClauses) ? analysis.missingClauses : [];
  const protective: string[] = Array.isArray(analysis.protectiveClauses) ? analysis.protectiveClauses : [];

  return pdfToBuffer((doc) => {
    // Brand Header Banner
    doc.rect(0, 0, doc.page.width, 96).fill(COLORS.brandDark);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(22).text('Aurora.ai', 48, 26);
    doc.font('Helvetica').fontSize(11).fillColor('#C7D2FE').text('Contract Clause Extractor & Risk Assessment Report', 48, 54);
    doc.fontSize(9).fillColor('#94A3B8').text('SRKIT HackForge 2026 • GAI-47 Legal Document Intelligence', 48, 70);

    doc.y = 116;

    // Contract Title & Info
    doc.fillColor(COLORS.brandDark).font('Helvetica-Bold').fontSize(16).text(analysis.title || analysis.originalFilename || 'Contract Report');
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.muted);
    doc.text(`Contract Type: ${analysis.contractType || 'Unknown'}   •   Pages: ${analysis.pageCount || 1}   •   Extraction: ${analysis.extractionMethod || 'N/A'}   •   Model: ${analysis.aiModelUsed || 'N/A'}`);
    doc.text(`Analyzed On: ${new Date(analysis.createdAt || Date.now()).toLocaleString()}   •   Processing Time: ${analysis.processingTimeSec || 0}s`);
    doc.moveDown(1);

    // Executive Summary
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(12).text('Executive Summary');
    doc.moveTo(48, doc.y + 2).lineTo(doc.page.width - 48, doc.y + 2).strokeColor(COLORS.border).stroke();
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text).text(analysis.executiveSummary || 'No summary available.', { lineGap: 3 });
    doc.moveDown(1);

    // Risk Score Card
    ensureSpace(doc, 110);
    const boxY = doc.y;
    const catColor = severityColor(score.overallCategory || '');
    doc.roundedRect(48, boxY, doc.page.width - 96, 86, 8).fillAndStroke(COLORS.bgLight, COLORS.border);
    doc.fillColor(catColor).font('Helvetica-Bold').fontSize(30).text(`${score.overallScore ?? 0}`, 64, boxY + 14, { width: 70, align: 'center' });
    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8.5).text('/ 100 RISK SCORE', 60, boxY + 52, { width: 78, align: 'center' });

    doc.fillColor(catColor).font('Helvetica-Bold').fontSize(13).text(score.overallCategory || 'UNSCORED', 155, boxY + 16);
    doc.fillColor(COLORS.text).font('Helvetica').fontSize(9).text(
      `Critical: ${score.criticalCount ?? 0}   |   High: ${score.highCount ?? 0}   |   Medium: ${score.mediumCount ?? 0}   |   Low: ${score.lowCount ?? 0}   |   No Risk: ${score.noRiskCount ?? 0}`,
      155,
      boxY + 36,
    );
    doc.fillColor(COLORS.muted).fontSize(8.5).text(
      `Missing Essential: ${score.missingEssentialCount ?? 0}   |   Unclear: ${score.unclearCount ?? 0}   |   Protective Clauses: ${score.protectiveCount ?? 0}`,
      155,
      boxY + 52,
    );
    doc.fillColor(COLORS.muted).fontSize(7.5).text(score.formulaExplanation || '', 155, boxY + 67, { width: doc.page.width - 215 });
    doc.y = boxY + 102;

    // Risk Distribution Bar
    ensureSpace(doc, 80);
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(12).text('Risk Distribution');
    doc.moveDown(0.4);
    const dist = [
      { label: 'Critical', count: score.criticalCount ?? 0, color: COLORS.critical },
      { label: 'High', count: score.highCount ?? 0, color: COLORS.high },
      { label: 'Medium', count: score.mediumCount ?? 0, color: COLORS.medium },
      { label: 'Low', count: score.lowCount ?? 0, color: COLORS.low },
      { label: 'No Risk', count: score.noRiskCount ?? 0, color: COLORS.safe },
    ];
    const maxCount = Math.max(1, ...dist.map((d) => d.count));
    for (const d of dist) {
      const y = doc.y;
      doc.fillColor(COLORS.text).font('Helvetica').fontSize(9).text(`${d.label}`, 48, y, { width: 65 });
      const barWidth = Math.max(4, Math.round((d.count / maxCount) * 320));
      doc.rect(115, y + 2, 320, 9).fill('#E2E8F0');
      if (d.count > 0) doc.rect(115, y + 2, barWidth, 9).fill(d.color);
      doc.fillColor(COLORS.muted).text(`${d.count}`, 445, y);
      doc.y = y + 16;
    }
    doc.moveDown(0.8);

    // Critical & High Risk Findings
    const majorRisks = risks.filter((r) => r.severity === 'CRITICAL RISK' || r.severity === 'HIGH RISK');
    doc.fillColor(COLORS.critical).font('Helvetica-Bold').fontSize(12).text(`Critical & High Risk Findings (${majorRisks.length})`);
    doc.moveDown(0.4);
    if (majorRisks.length === 0) {
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9.5).text('No critical or high-risk clauses were identified.');
    } else {
      for (const r of majorRisks) {
        ensureSpace(doc, 90);
        doc.roundedRect(48, doc.y, doc.page.width - 96, 4, 2).fill(severityColor(r.severity));
        doc.moveDown(0.4);
        doc.fillColor(severityColor(r.severity)).font('Helvetica-Bold').fontSize(10).text(`[${r.severity}] ${r.title} (Page ${r.pageNumber || 1})`);
        if (r.clauseReference) doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8.5).text(`Reference: ${r.clauseReference}`);
        doc.fillColor(COLORS.text).font('Helvetica-Oblique').fontSize(8.5).text(`"${(r.originalStatement || '').slice(0, 320)}"`);
        doc.fillColor(COLORS.text).font('Helvetica').fontSize(9).text(`Explanation: ${r.explanation}`);
        if (r.potentialImpact) doc.text(`Potential Impact: ${r.potentialImpact}`);
        if (r.suggestedImprovement) doc.fillColor(COLORS.brandDark).text(`Suggested Improvement: ${r.suggestedImprovement}`);
        doc.moveDown(0.6);
      }
    }
    doc.moveDown(0.6);

    // Medium & Low Risk Findings
    const minorRisks = risks.filter((r) => r.severity === 'MEDIUM RISK' || r.severity === 'LOW RISK');
    ensureSpace(doc, 50);
    doc.fillColor(COLORS.medium).font('Helvetica-Bold').fontSize(12).text(`Medium & Low Risk Findings (${minorRisks.length})`);
    doc.moveDown(0.4);
    if (minorRisks.length === 0) {
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9.5).text('No medium or low-risk findings were recorded.');
    } else {
      for (const r of minorRisks) {
        ensureSpace(doc, 60);
        doc.fillColor(severityColor(r.severity)).font('Helvetica-Bold').fontSize(9.5).text(`[${r.severity}] ${r.title} (Page ${r.pageNumber || 1})`);
        doc.fillColor(COLORS.text).font('Helvetica').fontSize(8.8).text(`${r.explanation}`);
        if (r.suggestedImprovement) doc.fillColor(COLORS.muted).text(`Suggestion: ${r.suggestedImprovement}`);
        doc.moveDown(0.4);
      }
    }
    doc.moveDown(0.6);

    // Extracted Clauses
    ensureSpace(doc, 50);
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(12).text(`Extracted Clauses (${clauses.length})`);
    doc.moveDown(0.4);
    for (const c of clauses) {
      ensureSpace(doc, 65);
      doc.fillColor(COLORS.brandDark).font('Helvetica-Bold').fontSize(9.5).text(
        `${c.clauseName}  •  Page ${c.pageNumber || 1}${c.sectionNumber ? ` (§${c.sectionNumber})` : ''}  •  `,
        { continued: true },
      );
      doc.fillColor(severityColor(c.riskLevel)).text(c.riskLevel);
      doc.fillColor(COLORS.text).font('Helvetica').fontSize(8.8).text(c.explanation || '');
      if (c.recommendedAction) doc.fillColor(COLORS.muted).fontSize(8.3).text(`Action: ${c.recommendedAction}`);
      doc.moveDown(0.35);
    }
    doc.moveDown(0.6);

    // Missing / Unclear Clauses
    const actionMissing = missing.filter((m) => m.status !== 'NOT_NECESSARY');
    ensureSpace(doc, 50);
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(12).text(`Missing & Unclear Clauses (${actionMissing.length})`);
    doc.moveDown(0.4);
    if (actionMissing.length === 0) {
      doc.fillColor(COLORS.safe).font('Helvetica').fontSize(9.5).text('All essential clauses for this contract type appear present.');
    } else {
      for (const m of actionMissing) {
        ensureSpace(doc, 45);
        doc.fillColor(m.status === 'MISSING' ? COLORS.high : COLORS.medium).font('Helvetica-Bold').fontSize(9).text(`[${m.status} • ${m.importance}] ${m.clauseName}`);
        doc.fillColor(COLORS.text).font('Helvetica').fontSize(8.5).text(m.explanation);
        doc.fillColor(COLORS.muted).text(`Recommended: ${m.recommendedAddition}`);
        doc.moveDown(0.3);
      }
    }
    doc.moveDown(0.6);

    // Protective Clauses
    if (protective.length > 0) {
      ensureSpace(doc, 45);
      doc.fillColor(COLORS.safe).font('Helvetica-Bold').fontSize(12).text(`Protective Clauses Identified (${protective.length})`);
      doc.moveDown(0.3);
      for (const p of protective) {
        doc.fillColor(COLORS.text).font('Helvetica').fontSize(9).text(`• ${p}`);
      }
      doc.moveDown(0.6);
    }

    // Final Assessment & Disclaimer
    ensureSpace(doc, 70);
    doc.roundedRect(48, doc.y, doc.page.width - 96, 56, 6).fillAndStroke('#FEF2F2', '#FECACA');
    const dy = doc.y;
    doc.fillColor('#991B1B').font('Helvetica-Bold').fontSize(9).text('Final Assessment & Legal Disclaimer', 60, dy + 8);
    doc.fillColor('#7F1D1D').font('Helvetica').fontSize(8).text(
      `${score.exposureSummary || ''} This report is generated by Aurora.ai for informational review only and does NOT constitute legal advice. No AI score guarantees a contract is free of legal risk. Consult a qualified attorney before signing.`,
      60,
      dy + 22,
      { width: doc.page.width - 120 },
    );

    addPageFooters(doc, 'Risk Assessment Report');
  });
}

/**
 * Generate an Annotated Contract PDF preserving the original contract wording
 * with color-coded highlights for identified clauses.
 */
export async function generateAnnotatedContractPdf(analysis: any): Promise<Buffer> {
  const pages: Array<{ pageNumber: number; text: string }> = Array.isArray(analysis.pages) ? analysis.pages : [];
  const clauses: any[] = Array.isArray(analysis.clauses) ? analysis.clauses : [];

  return pdfToBuffer((doc) => {
    // Cover/Legend header on page 1
    doc.rect(0, 0, doc.page.width, 72).fill(COLORS.brandDark);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(`Annotated Contract: ${analysis.title || 'Contract'}`, 48, 20);
    doc.font('Helvetica').fontSize(9).fillColor('#C7D2FE').text(
      `Type: ${analysis.contractType || 'Unknown'}  •  Risk Score: ${analysis.riskScore?.overallScore ?? 0}/100 (${analysis.riskScore?.overallCategory || 'UNSCORED'})`,
      48,
      44,
    );

    doc.y = 86;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.text).text('Highlight Legend:  ', { continued: true });
    doc.fillColor(COLORS.critical).text('■ Red = Critical/High Risk   ', { continued: true });
    doc.fillColor(COLORS.medium).text('■ Orange = Medium Risk   ', { continued: true });
    doc.fillColor(COLORS.low).text('■ Yellow = Low Risk   ', { continued: true });
    doc.fillColor(COLORS.safe).text('■ Green = No Identified Risk');
    doc.moveDown(0.8);

    const effectivePages = pages.length > 0 ? pages : [{ pageNumber: 1, text: '(No page text available)' }];

    for (let idx = 0; idx < effectivePages.length; idx++) {
      const p = effectivePages[idx]!;
      if (idx > 0) doc.addPage();

      doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(11).text(`Original Document — Page ${p.pageNumber}`);
      doc.moveTo(48, doc.y + 2).lineTo(doc.page.width - 48, doc.y + 2).strokeColor(COLORS.border).stroke();
      doc.moveDown(0.5);

      const pageClauses = clauses.filter((c) => Number(c.pageNumber) === Number(p.pageNumber));
      const paragraphs = String(p.text || '').split(/\n{2,}/);

      for (const para of paragraphs) {
        const trimmed = para.trim();
        if (!trimmed) continue;

        const normPara = trimmed.toLowerCase().replace(/\s+/g, ' ');
        const matched = pageClauses.find((c) => {
          const probe = String(c.originalText || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
          return probe.length > 10 && normPara.includes(probe);
        });

        ensureSpace(doc, 38);
        if (matched) {
          const bg = highlightBgColor(matched.riskLevel);
          const fg = severityColor(matched.riskLevel);
          const startY = doc.y;
          const textWidth = doc.page.width - 112;
          const height = doc.heightOfString(trimmed, { width: textWidth, fontSize: 9.2 } as any) + 22;

          doc.roundedRect(48, startY, doc.page.width - 96, height, 4).fill(bg);
          doc.rect(48, startY, 4, height).fill(fg);
          doc.fillColor(fg).font('Helvetica-Bold').fontSize(7.5).text(
            `[${matched.riskLevel}] ${matched.clauseName}${matched.sectionNumber ? ` (§${matched.sectionNumber})` : ''}`,
            58,
            startY + 5,
            { width: textWidth },
          );
          doc.fillColor('#1E293B').font('Helvetica').fontSize(9.2).text(trimmed, 58, startY + 16, { width: textWidth });
          doc.y = startY + height + 8;
        } else {
          doc.fillColor('#334155').font('Helvetica').fontSize(9.2).text(trimmed, 48, doc.y, {
            width: doc.page.width - 96,
            lineGap: 2,
          });
          doc.moveDown(0.5);
        }
      }
    }

    addPageFooters(doc, 'Annotated Contract Copy');
  });
}
