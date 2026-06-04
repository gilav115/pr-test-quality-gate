import { Report, Finding, ChangedArea, ArtifactDetail, EvidenceBasis } from '../types'
import { computeLineCoveragePct } from '../gate/decision'

const STATUS_EMOJI = { green: '🟢', orange: '🟡', red: '🔴' }

// Short label shown in the Changed Areas table evidence column
const BASIS_LABEL: Record<EvidenceBasis, string> = {
  proven: '✅ proven',
  strong: '✓ strong',
  moderate: '~ moderate',
  weak: '⚠ weak',
  none: '✗ none',
}

/**
 * Renders the full gate report as a GitHub-flavoured Markdown string.
 * Sections are omitted when they have no content (e.g. no validated findings).
 */
export function renderMarkdown(report: Report): string {
  const lines: string[] = []
  const e = STATUS_EMOJI[report.gateStatus]

  const confidenceNote = report.gateConfidence === 'low' ? ' _(low confidence — limited evidence)_' : ''
  lines.push(`# ${e} PR Test Quality Gate — ${capitalise(report.gateStatus)}${confidenceNote}`)
  lines.push('')
  lines.push(`**${report.gateReason}**`)
  lines.push('')
  lines.push(`_Run at ${report.runAt} · PR #${report.pr.number} · ${report.pr.sha.slice(0, 7)}_`)
  lines.push('')

  // Scope
  lines.push('## Scope')
  lines.push(`${report.pr.changedFiles.length} file(s) changed.`)
  lines.push('')

  const prodFiles = report.changedAreas.filter((a) => a.fileType === 'production')
  const testFiles = report.changedAreas.filter((a) => a.fileType === 'test')
  if (prodFiles.length) {
    lines.push(`**Production:** ${prodFiles.map((a) => `\`${a.file}\``).join(', ')}`)
  }
  if (testFiles.length) {
    lines.push(`**Tests:** ${testFiles.map((a) => `\`${a.file}\``).join(', ')}`)
  }
  lines.push('')

  // Inputs
  lines.push('## Inputs')
  inputLine(lines, 'Test results', report.inputs.testResults)
  inputLine(lines, 'Coverage', report.inputs.coverage)
  inputLine(lines, 'Requirements', report.inputs.requirements)
  if (report.deterministicOnly) {
    lines.push('> Crew analysis was not enabled — findings are deterministic only.')
  }
  lines.push('')

  // Changed areas table (docs-only files are filtered out as low-signal)
  const scoredAreas = report.changedAreas.filter((a) => a.fileType !== 'docs')
  if (scoredAreas.length > 0) {
    lines.push('## Changed Areas')
    lines.push('')
    lines.push('| File | Lines | Critical | Coverage | Evidence |')
    lines.push('|------|-------|----------|----------|----------|')
    for (const area of scoredAreas) {
      const crit = area.isCriticalPath ? '⚠️' : '—'
      const cov = area.fileType === 'production' ? formatCoverage(area) : 'n/a'
      const evidence = area.fileType === 'production'
        ? `${BASIS_LABEL[area.evidenceScore.basis]} (${area.evidenceScore.score})`
        : 'n/a'
      lines.push(
        `| \`${area.file}\` | ${area.lineRange.start}–${area.lineRange.end} | ${crit} | ${cov} | ${evidence} |`
      )
    }
    lines.push('')

    // Evidence detail: facts and gaps per production area
    const productionAreas = scoredAreas.filter((a) => a.fileType === 'production')
    if (productionAreas.length > 0) {
      lines.push('<details><summary>Evidence detail</summary>')
      lines.push('')
      for (const area of productionAreas) {
        const { facts, assumptions, gaps } = area.evidenceScore
        lines.push(`**\`${area.file}\`**`)
        if (facts.length > 0) lines.push(facts.map((f) => `* ✓ ${f}`).join('\n'))
        if (assumptions.length > 0) lines.push(assumptions.map((a) => `* ~ ${a}`).join('\n'))
        if (gaps.length > 0) lines.push(gaps.map((g) => `* ? ${g}`).join('\n'))
        lines.push('')
      }
      lines.push('</details>')
      lines.push('')
    }
  }

  // Validated findings — evidence-based facts
  const evidenceBased = report.findings.filter((f) => f.type === 'evidence-based')
  if (evidenceBased.length > 0) {
    lines.push('## Validated Findings')
    lines.push('')
    for (const f of evidenceBased) renderFinding(lines, f)
  }

  // Weak evidence — reasoned concerns, not confirmed defects
  const riskFindings = report.findings.filter((f) => f.type === 'evidence-based-risk')
  if (riskFindings.length > 0) {
    lines.push('## Weak Evidence')
    lines.push('')
    for (const f of riskFindings) renderFinding(lines, f)
  }

  // Unknowns — what could not be determined
  const unknowns = report.findings.filter((f) => f.type === 'unknown')
  if (unknowns.length > 0) {
    lines.push('## Unknowns')
    lines.push('')
    for (const f of unknowns) renderFinding(lines, f)
  }

  // Recommended actions — all blocking and warning findings as a quick-action list
  const actionable = report.findings.filter(
    (f) => f.severity === 'blocking' || f.severity === 'warning'
  )
  if (actionable.length > 0) {
    lines.push('## Recommended Actions')
    lines.push('')
    for (const f of actionable) {
      lines.push(
        `- ${f.summary} (\`${f.evidence.file}${f.evidence.lineRange ? `:${f.evidence.lineRange.start}` : ''}\`)`
      )
    }
    lines.push('')
  }

  lines.push('---')
  lines.push(
    '_Generated by [PR Test Quality Gate](https://github.com/gilav115/pr-test-quality-gate)_'
  )

  return lines.join('\n')
}

/** Appends a single input availability line. Each status maps to an explicit statement. */
function inputLine(lines: string[], label: string, detail: ArtifactDetail) {
  switch (detail.status) {
    case 'not_configured':
      lines.push(`* **${label}:** _not configured_`)
      break
    case 'not_found':
      lines.push(`* **${label}:** _configured but no files found_`)
      break
    case 'parse_error':
      lines.push(`* **${label}:** _files found but failed to parse — ${detail.parseErrors.join('; ')}_`)
      break
    case 'empty':
      lines.push(`* **${label}:** _files parsed but contain no data_`)
      break
    case 'found':
      lines.push(`* **${label}:** ${detail.files.map((f) => `\`${f}\``).join(', ')}`)
      break
  }
}

/** Renders a single finding with its severity icon and evidence reference. */
function renderFinding(lines: string[], f: Finding) {
  const sev = f.severity === 'blocking' ? '🔴' : f.severity === 'warning' ? '🟡' : 'ℹ️'
  lines.push(`${sev} **${f.summary}**`)
  if (f.evidence.file) {
    const ref = `${f.evidence.file}${f.evidence.lineRange ? `:${f.evidence.lineRange.start}–${f.evidence.lineRange.end}` : ''}`
    lines.push(
      `  > Evidence: \`${ref}\`${f.evidence.testCase ? ` · test: \`${f.evidence.testCase}\`` : ''}`
    )
  }
  lines.push('')
}

/**
 * Returns a percentage string for how many changed lines in this area are covered,
 * or descriptive text when coverage data is absent.
 */
function formatCoverage(area: ChangedArea): string {
  if (area.coveredLines === null) return '_no data_'
  if (area.changedLineCount === 0) return '—'
  return `${computeLineCoveragePct(area.coveredLines.length, area.changedLineCount)}%`
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
