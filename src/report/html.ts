import { Report, Finding, ChangedArea, ArtifactDetail, EvidenceBasis } from '../types'

// ---------------------------------------------------------------------------
// XSS safety — every user-supplied string goes through esc()
// ---------------------------------------------------------------------------

function esc(s: string | number | null | undefined): string {
  if (s === null || s === undefined) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

const STATUS_COLOR: Record<string, string> = { green: '#16a34a', orange: '#ea580c', red: '#dc2626' }
const STATUS_ICON: Record<string, string> = { green: '✔', orange: '⚠', red: '✖' }

const BASIS_CLASS: Record<EvidenceBasis, string> = {
  proven: 'basis-proven',
  strong: 'basis-strong',
  moderate: 'basis-moderate',
  weak: 'basis-weak',
  none: 'basis-none',
}

const SEV_CLASS: Record<string, string> = {
  blocking: 'sev-blocking',
  warning: 'sev-warning',
  info: 'sev-info',
}

function artifactStatusLabel(detail: ArtifactDetail): string {
  switch (detail.status) {
    case 'found': return `<span class="badge badge-ok">found</span> ${detail.files.map((f) => `<code>${esc(f)}</code>`).join(', ')}`
    case 'not_configured': return '<span class="badge badge-muted">not configured</span>'
    case 'not_found': return '<span class="badge badge-warn">configured — no files found</span>'
    case 'parse_error': return `<span class="badge badge-err">parse error</span> ${esc(detail.parseErrors.join('; '))}`
    case 'empty': return '<span class="badge badge-warn">parsed — no data</span>'
  }
}

function renderChangedAreasTable(areas: ChangedArea[]): string {
  const scoredAreas = areas.filter((a) => a.fileType !== 'docs')
  if (scoredAreas.length === 0) return ''

  const rows = scoredAreas.map((area) => {
    const crit = area.isCriticalPath ? '<span class="badge badge-warn">critical</span>' : '—'
    const cov = area.fileType === 'production' ? formatCoverage(area) : '<span class="muted">n/a</span>'
    const evidence = area.fileType === 'production'
      ? `<span class="${BASIS_CLASS[area.evidenceScore.basis]}">${esc(area.evidenceScore.basis)}</span> <span class="muted">(${area.evidenceScore.score})</span>`
      : '<span class="muted">n/a</span>'

    const factsHtml = area.evidenceScore.facts.length > 0
      ? `<ul class="fact-list">${area.evidenceScore.facts.map((f) => `<li class="fact">✓ ${esc(f)}</li>`).join('')}</ul>`
      : ''
    const gapsHtml = area.evidenceScore.gaps.length > 0
      ? `<ul class="fact-list">${area.evidenceScore.gaps.map((g) => `<li class="gap">? ${esc(g)}</li>`).join('')}</ul>`
      : ''
    const detail = factsHtml || gapsHtml
      ? `<details class="evidence-detail"><summary>evidence detail</summary>${factsHtml}${gapsHtml}</details>`
      : ''

    return `
      <tr>
        <td><code>${esc(area.file)}</code>${detail}</td>
        <td class="muted">${esc(area.lineRange.start)}–${esc(area.lineRange.end)}</td>
        <td>${crit}</td>
        <td>${cov}</td>
        <td>${evidence}</td>
      </tr>`
  })

  return `
    <table>
      <thead><tr><th>File</th><th>Lines</th><th>Critical</th><th>Coverage</th><th>Evidence</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>`
}

function renderFinding(f: Finding): string {
  const sevClass = SEV_CLASS[f.severity] ?? 'sev-info'
  const ref = f.evidence.file
    ? `<code>${esc(f.evidence.file)}${f.evidence.lineRange ? `:${f.evidence.lineRange.start}` : ''}</code>`
    : ''
  const testRef = f.evidence.testCase ? ` · test: <code>${esc(f.evidence.testCase)}</code>` : ''
  return `
    <div class="finding ${sevClass}">
      <span class="badge ${sevClass}-badge">${esc(f.severity)}</span>
      <span class="finding-summary">${esc(f.summary)}</span>
      ${ref ? `<div class="finding-evidence">${ref}${testRef}</div>` : ''}
    </div>`
}

function formatCoverage(area: ChangedArea): string {
  if (area.coveredLines === null) return '<span class="muted">no data</span>'
  if (area.changedLineCount === 0) return '—'
  const pct = Math.round((area.coveredLines.length / area.changedLineCount) * 100)
  const cls = pct >= 80 ? 'cov-good' : pct >= 50 ? 'cov-ok' : 'cov-poor'
  return `<span class="${cls}">${pct}%</span>`
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Renders a self-contained HTML report. All user data is HTML-escaped.
 * No external resources — safe to embed as a CI artefact without a server.
 */
export function renderHTML(report: Report): string {
  const statusColor = STATUS_COLOR[report.gateStatus] ?? '#64748b'
  const statusIcon = STATUS_ICON[report.gateStatus] ?? '?'
  const confidenceNote = report.gateConfidence === 'low' ? ' <span class="muted">(low confidence — limited evidence)</span>' : ''

  const blockingFindings = report.findings.filter((f) => f.type === 'evidence-based' && f.severity === 'blocking')
  const warningFindings = report.findings.filter((f) => f.severity === 'warning')
  const infoFindings = report.findings.filter((f) => f.severity === 'info' || f.type === 'informational')

  const findingsSections = [
    blockingFindings.length > 0
      ? `<h3>Blocking</h3>${blockingFindings.map(renderFinding).join('')}`
      : '',
    warningFindings.length > 0
      ? `<h3>Warnings</h3>${warningFindings.map(renderFinding).join('')}`
      : '',
    infoFindings.length > 0
      ? `<details class="evidence-detail"><summary>${infoFindings.length} informational finding(s)</summary>${infoFindings.map(renderFinding).join('')}</details>`
      : '',
  ].filter(Boolean).join('\n')

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PR Test Quality Gate · ${esc(report.gateStatus.toUpperCase())}</title>
  <style>
    :root {
      --status: ${statusColor};
      --bg: #f1f5f9;
      --card: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --green: #16a34a;
      --orange: #ea580c;
      --red: #dc2626;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; font-size: 14px; line-height: 1.6; color: var(--text); background: var(--bg); padding: 24px; }
    .container { max-width: 960px; margin: 0 auto; }

    .banner { background: var(--status); color: #fff; border-radius: 10px; padding: 20px 28px; margin-bottom: 20px; display: flex; align-items: center; gap: 18px; }
    .banner-icon { font-size: 36px; line-height: 1; }
    .banner h1 { font-size: 22px; font-weight: 700; }
    .banner .reason { opacity: 0.9; margin-top: 4px; font-size: 15px; }

    .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 20px 24px; margin-bottom: 16px; }
    .card h2 { font-size: 15px; font-weight: 600; margin-bottom: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .card h3 { font-size: 14px; font-weight: 600; margin: 14px 0 8px; }

    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 16px; }
    .meta-item .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .meta-item .value { font-size: 16px; font-weight: 700; margin-top: 2px; }

    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; padding: 7px 10px; background: var(--bg); border-bottom: 2px solid var(--border); font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    td { padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    tr:last-child td { border-bottom: none; }

    code { font-family: 'SF Mono', 'Cascadia Code', Consolas, monospace; background: var(--bg); padding: 1px 5px; border-radius: 3px; font-size: 12px; word-break: break-all; }

    .badge { display: inline-block; padding: 2px 8px; border-radius: 9999px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .badge-ok { background: #dcfce7; color: #166534; }
    .badge-warn { background: #ffedd5; color: #9a3412; }
    .badge-err { background: #fee2e2; color: #991b1b; }
    .badge-muted { background: var(--bg); color: var(--muted); }

    .basis-proven { color: var(--green); font-weight: 600; }
    .basis-strong { color: #2563eb; font-weight: 600; }
    .basis-moderate { color: #d97706; }
    .basis-weak { color: var(--red); }
    .basis-none { color: var(--muted); }

    .cov-good { color: var(--green); font-weight: 600; }
    .cov-ok { color: #d97706; }
    .cov-poor { color: var(--red); font-weight: 600; }

    .finding { border-left: 3px solid var(--border); padding: 10px 14px; margin-bottom: 8px; border-radius: 0 5px 5px 0; }
    .sev-blocking { border-color: var(--red); }
    .sev-warning { border-color: var(--orange); }
    .sev-info { border-color: #3b82f6; }
    .sev-blocking-badge { background: #fee2e2; color: #991b1b; }
    .sev-warning-badge { background: #ffedd5; color: #9a3412; }
    .sev-info-badge { background: #e0f2fe; color: #075985; }
    .finding-summary { font-weight: 500; margin-left: 6px; }
    .finding-evidence { font-size: 12px; color: var(--muted); margin-top: 4px; }

    .fact-list { list-style: none; font-size: 12px; margin-top: 6px; }
    .fact { color: var(--green); }
    .gap { color: var(--muted); }

    details.evidence-detail { margin-top: 6px; }
    summary { cursor: pointer; font-size: 12px; color: var(--muted); user-select: none; }
    details[open] summary { margin-bottom: 6px; }

    .input-row { display: flex; gap: 12px; align-items: baseline; padding: 6px 0; border-bottom: 1px solid var(--border); }
    .input-row:last-child { border-bottom: none; }
    .input-label { font-weight: 600; width: 130px; flex-shrink: 0; }

    .muted { color: var(--muted); }
    .footer { text-align: center; color: var(--muted); font-size: 12px; margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); }
    .footer a { color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">

    <div class="banner">
      <div class="banner-icon">${statusIcon}</div>
      <div>
        <h1>PR Test Quality Gate — ${esc(report.gateStatus.toUpperCase())}${confidenceNote}</h1>
        <div class="reason">${esc(report.gateReason)}</div>
      </div>
    </div>

    <div class="card">
      <div class="meta-grid">
        <div class="meta-item">
          <div class="label">PR</div>
          <div class="value">#${esc(report.pr.number)} <span class="muted" style="font-size:13px;font-weight:400">${esc(report.pr.sha.slice(0, 7))}</span></div>
        </div>
        <div class="meta-item">
          <div class="label">Confidence</div>
          <div class="value">${esc(report.gateConfidence)}</div>
        </div>
        <div class="meta-item">
          <div class="label">Findings</div>
          <div class="value">${esc(report.findings.length)}</div>
        </div>
        <div class="meta-item">
          <div class="label">Changed files</div>
          <div class="value">${esc(report.pr.changedFiles.length)}</div>
        </div>
        <div class="meta-item">
          <div class="label">Run at</div>
          <div class="value" style="font-size:13px;font-weight:500">${esc(report.runAt)}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Inputs</h2>
      <div class="input-row"><span class="input-label">Test results</span><span>${artifactStatusLabel(report.inputs.testResults)}</span></div>
      <div class="input-row"><span class="input-label">Coverage</span><span>${artifactStatusLabel(report.inputs.coverage)}</span></div>
      <div class="input-row"><span class="input-label">Requirements</span><span>${artifactStatusLabel(report.inputs.requirements)}</span></div>
      ${report.deterministicOnly ? '<p class="muted" style="margin-top:10px;font-size:12px">Crew analysis was not enabled — findings are deterministic only.</p>' : ''}
    </div>

    ${report.changedAreas.filter((a) => a.fileType !== 'docs').length > 0 ? `
    <div class="card">
      <h2>Changed Areas</h2>
      ${renderChangedAreasTable(report.changedAreas)}
    </div>` : ''}

    ${report.findings.length > 0 ? `
    <div class="card">
      <h2>Findings</h2>
      ${findingsSections}
    </div>` : ''}

    ${report.policyRulesApplied.length > 0 ? `
    <div class="card">
      <h2>Policy Rules Applied</h2>
      <p>${report.policyRulesApplied.map((r) => `<code>${esc(r)}</code>`).join(' &nbsp;')}</p>
    </div>` : ''}

    <footer class="footer">
      Generated by <a href="https://github.com/gilav115/pr-test-quality-gate">PR Test Quality Gate</a> &nbsp;·&nbsp; ${esc(report.runAt)}
    </footer>

  </div>
</body>
</html>`
}
