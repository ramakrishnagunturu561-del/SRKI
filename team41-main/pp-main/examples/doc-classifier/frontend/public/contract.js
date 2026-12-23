// Aurora.ai — Contract Clause Extractor & Risk Highlighter (GAI-47)
(function () {
  let contractsList = [];
  let activeContract = null;
  let viewerFilter = 'ALL';
  let riskFilter = 'ALL';
  let currentRiskNavIdx = -1;
  let selectedClauseIdx = -1;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function authHeaders() {
    const token = localStorage.getItem('aurora_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function getUserId() {
    try {
      const s = JSON.parse(localStorage.getItem('aurora_session') || 'null');
      return s?.id || 'anonymous';
    } catch {
      return 'anonymous';
    }
  }

  function severityClass(sev) {
    const s = String(sev || '').toUpperCase();
    if (s.includes('CRITICAL')) return 'ci-sev-critical';
    if (s.includes('HIGH')) return 'ci-sev-high';
    if (s.includes('MEDIUM')) return 'ci-sev-medium';
    if (s.includes('LOW')) return 'ci-sev-low';
    return 'ci-sev-none';
  }

  function highlightClass(sev) {
    const s = String(sev || '').toUpperCase();
    if (s.includes('CRITICAL') || s.includes('HIGH')) return 'ci-hl-red';
    if (s.includes('MEDIUM')) return 'ci-hl-orange';
    if (s.includes('LOW')) return 'ci-hl-yellow';
    return 'ci-hl-green';
  }

  function scoreStrokeColor(score) {
    if (score >= 75) return '#dc2626';
    if (score >= 50) return '#ef4444';
    if (score >= 25) return '#f59e0b';
    if (score >= 8) return '#eab308';
    return '#10b981';
  }

  async function loadContractsHistory() {
    try {
      const res = await fetch(`/api/contracts?userId=${encodeURIComponent(getUserId())}`, {
        headers: authHeaders(),
      });
      if (!res.ok) return;
      contractsList = await res.json();
      renderHistoryList();
      populateCompareSelects();
    } catch (err) {
      console.warn('Could not load contract history:', err);
    }
  }

  function renderHistoryList() {
    const container = document.getElementById('ci-history-list');
    if (!container) return;
    if (!contractsList.length) {
      container.innerHTML = `<div style="text-align:center;color:var(--text-light);padding:24px;font-size:0.88rem;">No contracts analyzed yet. Upload a PDF, DOCX, or TXT contract to begin.</div>`;
      return;
    }

    container.innerHTML = contractsList
      .map((c) => {
        const sc = c.riskScore?.overallScore ?? 0;
        const cat = c.riskScore?.overallCategory || 'UNSCORED';
        const isActive = activeContract && activeContract._id === c._id;
        return `
          <div class="ci-history-item ${isActive ? 'active' : ''}" data-contract-id="${esc(c._id)}">
            <div class="ci-history-meta">
              <h5>${esc(c.title || c.originalFilename)}</h5>
              <span>${esc(c.contractType)} • ${c.pageCount || 1}p • ${esc(new Date(c.createdAt || Date.now()).toLocaleDateString())}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="ci-badge-pill ${severityClass(cat)}">${sc}/100</span>
              <button class="icon-btn ci-del-btn" data-del-id="${esc(c._id)}" title="Delete" style="padding:4px 8px;color:#dc2626;border-color:#fecaca;">&times;</button>
            </div>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('.ci-history-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.ci-del-btn')) return;
        const id = el.getAttribute('data-contract-id');
        if (id) openContractAnalysis(id);
      });
    });

    container.querySelectorAll('.ci-del-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-del-id');
        if (!id || !confirm('Delete this contract analysis?')) return;
        await fetch(`/api/contracts/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        if (activeContract && activeContract._id === id) {
          activeContract = null;
          document.getElementById('ci-workspace')?.classList.add('hidden');
        }
        await loadContractsHistory();
      });
    });
  }

  async function openContractAnalysis(id) {
    try {
      const res = await fetch(`/api/contracts/${encodeURIComponent(id)}`, {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error('Failed to load contract analysis');
      activeContract = await res.json();
      selectedClauseIdx = -1;
      currentRiskNavIdx = -1;
      renderActiveContract();
      renderHistoryList();
    } catch (err) {
      alert(err.message || 'Could not load analysis.');
    }
  }

  async function uploadContractFile(file) {
    if (!file) return;
    const progress = document.getElementById('ci-progress');
    const progressText = document.getElementById('ci-progress-text');
    if (progress) progress.classList.remove('hidden');
    if (progressText) {
      progressText.textContent = `Analyzing "${file.name}" — extracting pages, identifying clauses, assessing contextual risks & calculating risk score...`;
    }

    const formData = new FormData();
    formData.append('userId', getUserId());
    formData.append('file', file);

    try {
      const res = await fetch('/api/contracts/analyze', {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Contract analysis failed');

      activeContract = data;
      selectedClauseIdx = -1;
      currentRiskNavIdx = -1;
      await loadContractsHistory();
      renderActiveContract();
      switchCiSubtab('ci-tab-overview');
    } catch (err) {
      alert(`Error: ${err.message}`);
    } finally {
      if (progress) progress.classList.add('hidden');
    }
  }

  function switchCiSubtab(tabId) {
    document.querySelectorAll('.ci-subtab').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-ci-tab') === tabId);
    });
    document.querySelectorAll('.ci-tab-pane').forEach((p) => {
      p.classList.toggle('hidden', p.id !== tabId);
    });
  }

  function renderActiveContract() {
    const ws = document.getElementById('ci-workspace');
    if (!ws || !activeContract) return;
    ws.classList.remove('hidden');

    const titleEl = document.getElementById('ci-active-title');
    const metaEl = document.getElementById('ci-active-meta');
    if (titleEl) titleEl.textContent = activeContract.title || activeContract.originalFilename;
    if (metaEl) {
      const contractFlag = activeContract.isContract ? 'Verified Contract' : 'Non-Contract Document';
      const storageLabel = activeContract.storageMode === 'memory' ? 'Memory (MongoDB offline)' : 'MongoDB Saved';
      const statusLabel = activeContract.analysisStatus || 'completed';
      metaEl.textContent = `${activeContract.contractType} • ${contractFlag} (${activeContract.classificationConfidence || 0}% conf.) • ${activeContract.pageCount || 1} page(s) • Status: ${statusLabel} • Storage: ${storageLabel} • Extraction: ${activeContract.extractionMethod} • AI: ${activeContract.aiModelUsed} • ${activeContract.processingTimeSec || 0}s`;
    }

    const reportLink = document.getElementById('ci-dl-report-btn');
    const annotLink = document.getElementById('ci-dl-annotated-btn');
    if (reportLink) reportLink.href = `/api/contracts/${encodeURIComponent(activeContract._id)}/report-pdf`;
    if (annotLink) annotLink.href = `/api/contracts/${encodeURIComponent(activeContract._id)}/annotated-pdf`;

    renderOverview();
    renderInteractiveViewer();
    renderClausesTable();
    renderRisksPanel();
    renderMissingPanel();
    renderChatReset();
  }

  function renderOverview() {
    const score = activeContract.riskScore || {};
    const val = Math.max(0, Math.min(100, Number(score.overallScore ?? 0)));
    const cat = score.overallCategory || 'NO IDENTIFIED RISK';
    const r = 52;
    const circ = 2 * Math.PI * r;
    const dash = circ - (val / 100) * circ;
    const color = scoreStrokeColor(val);

    const scoreBox = document.getElementById('ci-score-container');
    if (scoreBox) {
      scoreBox.innerHTML = `
        <svg width="140" height="140" viewBox="0 0 140 140">
          <circle cx="70" cy="70" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="12"></circle>
          <circle cx="70" cy="70" r="${r}" fill="none" stroke="${color}" stroke-width="12"
            stroke-dasharray="${circ}" stroke-dashoffset="${dash}"
            stroke-linecap="round" transform="rotate(-90 70 70)"></circle>
          <text x="70" y="68" text-anchor="middle" font-size="30" font-weight="800" fill="${color}">${val}</text>
          <text x="70" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="#64748b">/ 100 RISK</text>
        </svg>
        <span class="ci-badge-pill ${severityClass(cat)}" style="font-size:0.8rem;">${esc(cat)}</span>
        <p style="font-size:0.8rem;color:#64748b;margin-top:4px;">${esc(score.exposureSummary || '')}</p>
      `;
    }

    const overviewBox = document.getElementById('ci-overview-details');
    if (overviewBox) {
      const protective = Array.isArray(activeContract.protectiveClauses) ? activeContract.protectiveClauses : [];
      const warnings = Array.isArray(activeContract.warnings) ? activeContract.warnings : [];
      overviewBox.innerHTML = `
        <h4 style="color:var(--text-main);margin-bottom:8px;">Executive Summary</h4>
        <p style="color:#334155;font-size:0.93rem;line-height:1.6;">${esc(activeContract.executiveSummary || 'No summary generated.')}</p>
        <div class="ci-kpi-grid">
          <div class="ci-kpi"><div class="num" style="color:#dc2626;">${score.criticalCount ?? 0}</div><div class="lbl">Critical</div></div>
          <div class="ci-kpi"><div class="num" style="color:#ef4444;">${score.highCount ?? 0}</div><div class="lbl">High</div></div>
          <div class="ci-kpi"><div class="num" style="color:#f59e0b;">${score.mediumCount ?? 0}</div><div class="lbl">Medium</div></div>
          <div class="ci-kpi"><div class="num" style="color:#ca8a04;">${score.lowCount ?? 0}</div><div class="lbl">Low</div></div>
          <div class="ci-kpi"><div class="num" style="color:#16a34a;">${score.noRiskCount ?? 0}</div><div class="lbl">No Risk</div></div>
          <div class="ci-kpi"><div class="num" style="color:#4a72ff;">${score.missingEssentialCount ?? 0}</div><div class="lbl">Missing Essential</div></div>
        </div>
        <div class="ci-formula-box">
          <strong>Transparent Scoring Method:</strong> ${esc(score.formulaExplanation || '')}<br/>
          <span>Breakdown: Severity pts = <b>${score.severityPoints ?? 0}</b> • Missing penalty = <b>+${score.missingPenalty ?? 0}</b> • Protective offset = <b>−${score.protectiveOffset ?? 0}</b></span>
        </div>
        ${protective.length ? `<div style="margin-top:14px;"><h5 style="color:#15803d;margin-bottom:6px;">Protective Clauses Identified (${protective.length})</h5><ul style="padding-left:18px;font-size:0.86rem;color:#334155;line-height:1.5;">${protective.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
        ${warnings.length ? `<div style="margin-top:12px;font-size:0.78rem;color:#92400e;background:#fffbeb;border:1px solid #fde68a;padding:10px 12px;border-radius:8px;"><strong>Analysis Notes:</strong> ${warnings.map((w) => esc(w)).join(' • ')}</div>` : ''}
      `;
    }
  }

  function renderInteractiveViewer() {
    const docSurface = document.getElementById('ci-doc-surface');
    const sidebarList = document.getElementById('ci-clause-sidebar-list');
    if (!docSurface || !sidebarList) return;

    const pages = Array.isArray(activeContract.pages) ? activeContract.pages : [];
    const clauses = Array.isArray(activeContract.clauses) ? activeContract.clauses : [];

    const filteredClauses = clauses
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) => viewerFilter === 'ALL' || c.riskLevel === viewerFilter);

    // Sidebar list
    sidebarList.innerHTML = filteredClauses.length
      ? filteredClauses
          .map(
            ({ c, idx }) => `
        <div class="ci-clause-item ${selectedClauseIdx === idx ? 'active' : ''}" data-clause-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
            <strong style="font-size:0.84rem;color:var(--text-main);">${esc(c.clauseName)}</strong>
            <span class="ci-badge-pill ${severityClass(c.riskLevel)}" style="font-size:0.65rem;padding:2px 6px;">${esc(c.riskLevel.replace(' RISK', ''))}</span>
          </div>
          <div style="font-size:0.74rem;color:#64748b;">Page ${c.pageNumber || 1}${c.sectionNumber ? ` • §${esc(c.sectionNumber)}` : ''}</div>
        </div>`,
          )
          .join('')
      : `<div style="color:#64748b;font-size:0.84rem;padding:10px;">No clauses match this filter.</div>`;

    sidebarList.querySelectorAll('.ci-clause-item').forEach((el) => {
      el.addEventListener('click', () => selectClause(Number(el.getAttribute('data-clause-idx'))));
    });

    // Document pages with highlighted original wording
    if (!pages.length) {
      docSurface.innerHTML = `<div style="color:#64748b;">Original page text unavailable.</div>`;
      return;
    }

    const pageJump = document.getElementById('ci-page-jump');
    if (pageJump) {
      pageJump.innerHTML =
        `<option value="">Jump to Page</option>` +
        pages.map((p) => `<option value="${p.pageNumber}">Page ${p.pageNumber}</option>`).join('');
    }

    docSurface.innerHTML = pages
      .map((page) => {
        const pageClauses = clauses
          .map((c, idx) => ({ c, idx }))
          .filter(({ c }) => Number(c.pageNumber) === Number(page.pageNumber));
        const paras = String(page.text || '').split(/\n{2,}/);

        const bodyHtml = paras
          .map((rawPara) => {
            const para = rawPara.trim();
            if (!para) return '';
            const normPara = para.toLowerCase().replace(/\s+/g, ' ');
            const match = pageClauses.find(({ c }) => {
              const probe = String(c.originalText || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 55);
              return probe.length >= 10 && normPara.includes(probe);
            });
            if (match) {
              const { c, idx } = match;
              return `
                <div class="ci-highlight ${highlightClass(c.riskLevel)} ${selectedClauseIdx === idx ? 'selected' : ''}" id="ci-hl-node-${idx}" data-clause-idx="${idx}">
                  <span class="ci-hl-label">${esc(c.riskLevel)} — ${esc(c.clauseName)}${c.sectionNumber ? ` (§${esc(c.sectionNumber)})` : ''}</span>
                  <div>${esc(para)}</div>
                </div>`;
            }
            return `<p style="margin:8px 0;">${esc(para)}</p>`;
          })
          .join('');

        return `<div class="ci-doc-page-header" id="ci-page-anchor-${page.pageNumber}">Page ${page.pageNumber}</div>${bodyHtml}`;
      })
      .join('');

    docSurface.querySelectorAll('.ci-highlight').forEach((el) => {
      el.addEventListener('click', () => selectClause(Number(el.getAttribute('data-clause-idx'))));
    });
  }

  function selectClause(idx) {
    const clauses = activeContract?.clauses || [];
    const clause = clauses[idx];
    if (!clause) return;
    selectedClauseIdx = idx;

    document.querySelectorAll('.ci-highlight').forEach((el) => {
      el.classList.toggle('selected', Number(el.getAttribute('data-clause-idx')) === idx);
    });
    document.querySelectorAll('.ci-clause-item').forEach((el) => {
      el.classList.toggle('active', Number(el.getAttribute('data-clause-idx')) === idx);
    });

    const node = document.getElementById(`ci-hl-node-${idx}`);
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'center' });

    const explainBox = document.getElementById('ci-explain-box');
    if (explainBox) {
      explainBox.classList.remove('hidden');
      explainBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
          <strong>${esc(clause.clauseName)}</strong>
          <span class="ci-badge-pill ${severityClass(clause.riskLevel)}" style="font-size:0.65rem;">${esc(clause.riskLevel)}</span>
        </div>
        <div style="font-size:0.75rem;color:#64748b;margin-bottom:6px;">Page ${clause.pageNumber || 1}${clause.sectionNumber ? ` • Section ${esc(clause.sectionNumber)}` : ''}</div>
        <p style="margin-bottom:6px;"><strong>Explanation:</strong> ${esc(clause.explanation)}</p>
        ${clause.potentialImpact ? `<p style="margin-bottom:6px;"><strong>Potential Impact:</strong> ${esc(clause.potentialImpact)}</p>` : ''}
        <p style="margin-bottom:6px;"><strong>Why this rating:</strong> ${esc(clause.reason)}</p>
        <p style="color:var(--primary);"><strong>Recommended Action:</strong> ${esc(clause.recommendedAction)}</p>
      `;
    }
  }

  function navigateRisk(delta) {
    const clauses = activeContract?.clauses || [];
    const riskyIndices = clauses
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) => c.riskLevel !== 'NO IDENTIFIED RISK')
      .map(({ idx }) => idx);
    if (!riskyIndices.length) return;
    currentRiskNavIdx = (currentRiskNavIdx + delta + riskyIndices.length) % riskyIndices.length;
    selectClause(riskyIndices[currentRiskNavIdx]);
  }

  function renderClausesTable() {
    const tbody = document.getElementById('ci-clauses-tbody');
    if (!tbody) return;
    const clauses = Array.isArray(activeContract.clauses) ? activeContract.clauses : [];
    if (!clauses.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:24px;">No target clauses were extracted from this document.</td></tr>`;
      return;
    }
    tbody.innerHTML = clauses
      .map(
        (c) => `
      <tr>
        <td><strong>${esc(c.clauseName)}</strong><br/><span style="font-size:0.75rem;color:#64748b;">Page ${c.pageNumber || 1}${c.sectionNumber ? `, §${esc(c.sectionNumber)}` : ''}</span></td>
        <td><span class="ci-badge-pill ${severityClass(c.riskLevel)}">${esc(c.riskLevel)}</span></td>
        <td style="max-width:260px;font-style:italic;color:#334155;">"${esc(String(c.originalText || '').slice(0, 220))}${String(c.originalText || '').length > 220 ? '…' : ''}"</td>
        <td>${esc(c.explanation)}</td>
        <td>${esc(c.potentialImpact || c.reason)}</td>
        <td style="color:#1e40af;">${esc(c.recommendedAction)}</td>
      </tr>`,
      )
      .join('');
  }

  function renderRisksPanel() {
    const container = document.getElementById('ci-risks-list');
    if (!container) return;
    const risks = (Array.isArray(activeContract.risks) ? activeContract.risks : []).filter(
      (r) => riskFilter === 'ALL' || r.severity === riskFilter,
    );
    if (!risks.length) {
      container.innerHTML = `<div style="color:#64748b;text-align:center;padding:24px;">No risk findings match the selected severity filter.</div>`;
      return;
    }
    container.innerHTML = risks
      .map(
        (r) => `
      <div class="ci-risk-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <h4 style="color:var(--text-main);margin:0;">${esc(r.title)}</h4>
          <span class="ci-badge-pill ${severityClass(r.severity)}">${esc(r.severity)}</span>
        </div>
        <div style="font-size:0.78rem;color:#64748b;margin-top:4px;">Page ${r.pageNumber || 1} • ${esc(r.clauseReference || 'Contract Provision')}</div>
        <blockquote>"${esc(r.originalStatement)}"</blockquote>
        <p style="font-size:0.87rem;margin-bottom:6px;"><strong>Explanation:</strong> ${esc(r.explanation)}</p>
        <p style="font-size:0.87rem;margin-bottom:6px;"><strong>Potential Impact:</strong> ${esc(r.potentialImpact)}</p>
        <p style="font-size:0.87rem;color:#1e40af;"><strong>Suggested Improvement:</strong> ${esc(r.suggestedImprovement)}</p>
      </div>`,
      )
      .join('');
  }

  function renderMissingPanel() {
    const container = document.getElementById('ci-missing-list');
    if (!container) return;
    const items = Array.isArray(activeContract.missingClauses) ? activeContract.missingClauses : [];
    if (!items.length) {
      container.innerHTML = `<div style="color:#15803d;padding:20px;">All expected provisions appear present.</div>`;
      return;
    }
    container.innerHTML = items
      .map((m) => {
        const cls = m.status === 'MISSING' ? 'ci-sev-high' : m.status === 'UNCLEAR' ? 'ci-sev-medium' : 'ci-sev-none';
        return `
          <div class="ci-risk-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <strong>${esc(m.clauseName)}</strong>
              <span class="ci-badge-pill ${cls}">${esc(m.status.replace('_', ' '))} • ${esc(m.importance)}</span>
            </div>
            <p style="font-size:0.86rem;color:#334155;margin:8px 0 4px;">${esc(m.explanation)}</p>
            <p style="font-size:0.83rem;color:#4a72ff;"><strong>Recommended:</strong> ${esc(m.recommendedAddition)}</p>
          </div>`;
      })
      .join('');
  }

  function renderChatReset() {
    const log = document.getElementById('ci-chat-log');
    if (!log) return;
    log.innerHTML = `<div class="ci-msg-ai">Ask me anything about <strong>${esc(activeContract.title)}</strong>. I will answer strictly from this contract and include page/clause references.</div>`;
  }

  async function sendContractChat(questionText) {
    if (!activeContract) return alert('Select or analyze a contract first.');
    const input = document.getElementById('ci-chat-input');
    const q = (questionText ?? input?.value ?? '').trim();
    if (!q) return;
    if (input && !questionText) input.value = '';

    const log = document.getElementById('ci-chat-log');
    if (!log) return;
    const uDiv = document.createElement('div');
    uDiv.className = 'ci-msg-user';
    uDiv.textContent = q;
    log.appendChild(uDiv);

    const aDiv = document.createElement('div');
    aDiv.className = 'ci-msg-ai';
    aDiv.textContent = 'Analyzing contract clauses...';
    log.appendChild(aDiv);
    log.scrollTop = log.scrollHeight;

    try {
      const res = await fetch(`/api/contracts/${encodeURIComponent(activeContract._id)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ message: q }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chat failed');
      aDiv.textContent = data.answer || 'No response generated.';
    } catch (err) {
      aDiv.textContent = `Error: ${err.message}`;
    }
    log.scrollTop = log.scrollHeight;
  }

  function populateCompareSelects() {
    const selA = document.getElementById('ci-cmp-select-a');
    const selB = document.getElementById('ci-cmp-select-b');
    if (!selA || !selB) return;
    const opts = contractsList
      .map((c) => `<option value="${esc(c._id)}">${esc(c.title)} (${c.riskScore?.overallScore ?? 0}/100)</option>`)
      .join('');
    selA.innerHTML = `<option value="">Select Version A...</option>${opts}`;
    selB.innerHTML = `<option value="">Select Version B...</option>${opts}`;
  }

  async function runContractComparison() {
    const out = document.getElementById('ci-compare-result');
    const fileA = document.getElementById('ci-cmp-file-a')?.files?.[0];
    const fileB = document.getElementById('ci-cmp-file-b')?.files?.[0];
    const idA = document.getElementById('ci-cmp-select-a')?.value;
    const idB = document.getElementById('ci-cmp-select-b')?.value;

    if (out) out.innerHTML = `<div class="ci-card">Comparing contract versions... this may take a moment.</div>`;

    try {
      let res;
      if (fileA && fileB) {
        const fd = new FormData();
        fd.append('fileA', fileA);
        fd.append('fileB', fileB);
        res = await fetch('/api/contracts/compare', { method: 'POST', headers: authHeaders(), body: fd });
      } else if (idA && idB) {
        res = await fetch('/api/contracts/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ contractAId: idA, contractBId: idB }),
        });
      } else {
        throw new Error('Select two saved contracts OR upload both Version A and Version B files.');
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Comparison failed');
      renderComparisonResult(data.comparison);
    } catch (err) {
      if (out) out.innerHTML = `<div class="ci-card" style="color:#dc2626;">${esc(err.message)}</div>`;
    }
  }

  function renderComparisonResult(cmp) {
    const out = document.getElementById('ci-compare-result');
    if (!out || !cmp) return;
    const deltaColor = cmp.scoreDelta > 0 ? '#dc2626' : cmp.scoreDelta < 0 ? '#16a34a' : '#64748b';
    const renderList = (title, items, color) =>
      items.length
        ? `<div class="ci-card" style="margin-top:12px;"><h4 style="color:${color};margin-bottom:8px;">${esc(title)} (${items.length})</h4>${items
            .map(
              (it) => `<div style="padding:8px 0;border-bottom:1px solid #f1f5f9;"><strong>${esc(it.clauseName)}</strong> — <span style="font-size:0.84rem;color:#475569;">${esc(it.summary)}</span></div>`,
            )
            .join('')}</div>`
        : '';

    out.innerHTML = `
      <div class="ci-card">
        <h4 style="color:var(--text-main);margin-bottom:8px;">Comparison Summary</h4>
        <p style="font-size:0.9rem;color:#334155;margin-bottom:12px;">${esc(cmp.overallSummary)}</p>
        <div class="ci-kpi-grid">
          <div class="ci-kpi"><div class="num">${cmp.versionA.overallScore}</div><div class="lbl">Version A Score</div></div>
          <div class="ci-kpi"><div class="num">${cmp.versionB.overallScore}</div><div class="lbl">Version B Score</div></div>
          <div class="ci-kpi"><div class="num" style="color:${deltaColor};">${cmp.scoreDelta >= 0 ? '+' : ''}${cmp.scoreDelta}</div><div class="lbl">Risk Delta</div></div>
          <div class="ci-kpi"><div class="num">${cmp.addedClauses.length}</div><div class="lbl">Added</div></div>
          <div class="ci-kpi"><div class="num">${cmp.removedClauses.length}</div><div class="lbl">Removed</div></div>
          <div class="ci-kpi"><div class="num">${cmp.modifiedClauses.length}</div><div class="lbl">Modified</div></div>
        </div>
        <div class="ci-formula-box" style="margin-top:14px;">
          <strong>Key Area Changes:</strong><br/>
          • <b>Payment:</b> ${esc(cmp.keyAreaChanges.paymentTerms)}<br/>
          • <b>Termination:</b> ${esc(cmp.keyAreaChanges.terminationConditions)}<br/>
          • <b>Liability:</b> ${esc(cmp.keyAreaChanges.liabilityObligations)}
        </div>
      </div>
      ${renderList('Increased Risks', cmp.increasedRisks, '#dc2626')}
      ${renderList('Reduced Risks', cmp.reducedRisks, '#16a34a')}
      ${renderList('Added Clauses', cmp.addedClauses, '#4a72ff')}
      ${renderList('Removed Clauses', cmp.removedClauses, '#64748b')}
      ${renderList('Modified Clauses', cmp.modifiedClauses, '#d97706')}
    `;
  }

  function initContractIntelligence() {
    const dropzone = document.getElementById('ci-dropzone');
    const fileInput = document.getElementById('ci-file-input');

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-hover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-hover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag-hover');
        const f = e.dataTransfer.files?.[0];
        if (f) uploadContractFile(f);
      });
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        if (f) uploadContractFile(f);
        fileInput.value = '';
      });
    }

    document.querySelectorAll('.ci-subtab').forEach((btn) => {
      btn.addEventListener('click', () => switchCiSubtab(btn.getAttribute('data-ci-tab')));
    });

    document.getElementById('ci-viewer-filter')?.addEventListener('change', (e) => {
      viewerFilter = e.target.value;
      if (activeContract) renderInteractiveViewer();
    });

    document.getElementById('ci-risk-filter')?.addEventListener('change', (e) => {
      riskFilter = e.target.value;
      if (activeContract) renderRisksPanel();
    });

    document.getElementById('ci-page-jump')?.addEventListener('change', (e) => {
      const p = e.target.value;
      if (!p) return;
      document.getElementById(`ci-page-anchor-${p}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.getElementById('ci-reanalyze-btn')?.addEventListener('click', async () => {
      if (!activeContract?._id) return;
      const btn = document.getElementById('ci-reanalyze-btn');
      const progress = document.getElementById('ci-progress');
      const progressText = document.getElementById('ci-progress-text');
      if (btn) btn.disabled = true;
      if (progress) progress.classList.remove('hidden');
      if (progressText) progressText.textContent = `Re-analyzing "${activeContract.originalFilename}" from stored contract...`;

      try {
        const res = await fetch(`/api/contracts/${encodeURIComponent(activeContract._id)}/reanalyze`, {
          method: 'POST',
          headers: authHeaders(),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Re-analysis failed');
        activeContract = data;
        selectedClauseIdx = -1;
        currentRiskNavIdx = -1;
        await loadContractsHistory();
        renderActiveContract();
      } catch (err) {
        alert(`Re-analysis error: ${err.message}`);
      } finally {
        if (btn) btn.disabled = false;
        if (progress) progress.classList.add('hidden');
      }
    });

    document.getElementById('ci-prev-risk')?.addEventListener('click', () => navigateRisk(-1));
    document.getElementById('ci-next-risk')?.addEventListener('click', () => navigateRisk(1));

    document.getElementById('ci-chat-send')?.addEventListener('click', () => sendContractChat());
    document.getElementById('ci-chat-input')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') sendContractChat();
    });
    document.querySelectorAll('.ci-chip').forEach((chip) => {
      chip.addEventListener('click', () => sendContractChat(chip.textContent.trim()));
    });

    document.getElementById('ci-run-compare-btn')?.addEventListener('click', runContractComparison);

    // Load saved contracts whenever Contract Intelligence view is opened
    document.querySelector('[data-target="contract-view"]')?.addEventListener('click', loadContractsHistory);
    loadContractsHistory();
  }

  window.addEventListener('DOMContentLoaded', initContractIntelligence);
  window.auroraLoadContracts = loadContractsHistory;
})();
