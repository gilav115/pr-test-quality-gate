import * as core from '@actions/core'
import * as fs from 'fs'
import * as path from 'path'
import { loadConfig } from './config'
import { fetchPRDiff } from './diff'
import { runDeterministicChecks } from './checks/deterministic'
import { applyGatePolicy } from './gate/decision'
import { runCrew } from './crew/index'
import { renderMarkdown } from './report/markdown'
import { renderJSON } from './report/json'
import { renderHTML } from './report/html'
import { CrewOutput, Report, BlockingMode, GateStatus, GateDecision } from './types'
import { computeLineCoveragePct } from './gate/decision'

/**
 * Action entry point. Orchestrates the full pipeline:
 * config → diff → deterministic checks → (crew) → gate policy → reports → outputs.
 *
 * Exits with a non-zero code only when the configured blocking mode is triggered.
 * In `report-only` mode (the default) the action always exits 0.
 */
async function run(): Promise<void> {
  try {
    const configPath = core.getInput('config', { required: false }) || '.github/test-quality-gate.yml'
    const token = core.getInput('github-token', { required: true })
    const workspaceRoot = process.env.GITHUB_WORKSPACE ?? process.cwd()

    // Wire action inputs to environment variables so resolveApiKey in llm.ts picks them up.
    // Users pass keys as step inputs; we propagate them here before the crew runs.
    const openaiKey = core.getInput('openai-api-key', { required: false })
    const anthropicKey = core.getInput('anthropic-api-key', { required: false })
    if (openaiKey) {
      process.env.OPENAI_API_KEY = openaiKey
      core.setSecret(openaiKey)
    }
    if (anthropicKey) {
      process.env.ANTHROPIC_API_KEY = anthropicKey
      core.setSecret(anthropicKey)
    }

    // ── Configuration ────────────────────────────────────────────────────────
    core.startGroup('Configuration')
    const resolvedConfigPath = path.isAbsolute(configPath)
      ? configPath
      : path.join(workspaceRoot, configPath)
    const config = loadConfig(resolvedConfigPath)
    core.info(`Config: ${resolvedConfigPath}`)
    core.info(`Mode: ${config.mode}`)
    core.info(`Crew: ${config.crew.enabled ? `enabled (${config.crew.provider} / ${config.crew.defaultModel})` : 'disabled'}`)
    core.info(`Rules: failOnTestFailure=${config.rules.failOnTestFailure}, failOnMissingTestResults=${config.rules.failOnMissingTestResults}, minimumChangedLineCoverage=${config.rules.minimumChangedLineCoverage ?? 'off'}`)
    core.endGroup()

    // ── PR diff ───────────────────────────────────────────────────────────────
    core.startGroup('PR diff')
    const diff = await fetchPRDiff(token)
    core.info(`PR #${diff.number} (${diff.headSha.slice(0, 7)})`)
    core.info(`${diff.changedFiles.length} file(s) changed`)
    const byType = diff.changedFiles.reduce<Record<string, number>>((acc, f) => {
      acc[f.status] = (acc[f.status] ?? 0) + 1
      return acc
    }, {})
    core.info(`  ${Object.entries(byType).map(([s, n]) => `${n} ${s}`).join(', ')}`)
    core.endGroup()

    // ── Deterministic checks ──────────────────────────────────────────────────
    core.startGroup('Deterministic checks')
    const checks = await runDeterministicChecks(diff, config, workspaceRoot)

    core.info(`Artefacts:`)
    core.info(`  test results → ${checks.artifacts.testResults.status}${checks.artifacts.testResults.files.length > 0 ? ` (${checks.artifacts.testResults.files.length} file(s))` : ''}`)
    core.info(`  coverage     → ${checks.artifacts.coverage.status}${checks.artifacts.coverage.files.length > 0 ? ` (${checks.artifacts.coverage.files.length} file(s))` : ''}`)

    if (checks.artifacts.testResults.parseErrors.length > 0) {
      for (const e of checks.artifacts.testResults.parseErrors) core.warning(`Parse error (test results): ${e}`)
    }
    if (checks.artifacts.coverage.parseErrors.length > 0) {
      for (const e of checks.artifacts.coverage.parseErrors) core.warning(`Parse error (coverage): ${e}`)
    }

    const totalTests = checks.testResults.length
    if (totalTests > 0) {
      core.info(`Tests: ${totalTests} total — ${checks.failingTests.length} failing, ${checks.skippedTests.length} skipped`)
    }

    const prodAreas = checks.changedAreas.filter((a) => a.fileType === 'production')
    const testAreas = checks.changedAreas.filter((a) => a.fileType === 'test')
    core.info(`Changed areas: ${prodAreas.length} production, ${testAreas.length} test`)

    if (checks.criticalPathsChanged.length > 0) {
      core.info(`Critical paths changed: ${checks.criticalPathsChanged.join(', ')}`)
    }
    core.endGroup()

    // ── AI crew ───────────────────────────────────────────────────────────────
    let crew: CrewOutput | null = null
    let crewFailed = false
    if (config.crew.enabled) {
      core.startGroup('AI crew analysis')
      try {
        crew = await runCrew(diff, checks, config, workspaceRoot)
        const findingCount =
          crew.changeMapper.findings.length +
          crew.evidenceAnalyst.findings.length +
          crew.qualityReviewer.findings.length
        core.info(`Crew complete`)
        core.info(`  change mapper   : ${crew.changeMapper.findings.length} finding(s)`)
        core.info(`  evidence analyst: ${crew.evidenceAnalyst.findings.length} finding(s)`)
        core.info(`  quality reviewer: ${crew.qualityReviewer.findings.length} finding(s)`)
        core.info(`  total: ${findingCount} finding(s)`)
      } catch (err) {
        crewFailed = true
        core.warning(
          `Crew was enabled but failed — falling back to deterministic results only. ` +
          `Confidence is capped at medium. Error: ${err instanceof Error ? err.message : String(err)}`
        )
      }
      core.endGroup()
    }

    // ── Gate policy ───────────────────────────────────────────────────────────
    core.startGroup('Gate policy')
    const decision = applyGatePolicy(checks, config, crew, crewFailed)

    const statusLabel = { green: '✔ GREEN', orange: '⚠ ORANGE', red: '✖ RED' }[decision.status] ?? decision.status.toUpperCase()
    core.info(`Status: ${statusLabel}`)
    core.info(`Reason: ${decision.reason}`)
    core.info(`Confidence: ${decision.confidence}`)

    if (decision.policyRulesApplied.length > 0) {
      core.info(`Policy rules applied: ${decision.policyRulesApplied.join(', ')}`)
    }
    if (decision.strippedFindings.length > 0) {
      core.warning(`${decision.strippedFindings.length} finding(s) stripped — no evidence file reference`)
    }
    core.endGroup()

    // ── Reports ───────────────────────────────────────────────────────────────
    core.startGroup('Writing reports')
    const report: Report = {
      schemaVersion: '1',
      runAt: new Date().toISOString(),
      pr: {
        number: diff.number,
        sha: diff.headSha,
        changedFiles: diff.changedFiles.map((f) => f.filename),
      },
      inputs: checks.artifacts,
      changedAreas: checks.changedAreas,
      findings: decision.validatedFindings,
      gateStatus: decision.status,
      gateConfidence: decision.confidence,
      gateReason: decision.reason,
      policyRulesApplied: decision.policyRulesApplied,
      crewEnabled: config.crew.enabled,
      deterministicOnly: !config.crew.enabled || crew === null,
    }

    const mdPath = path.join(workspaceRoot, config.output.markdown)
    const jsonPath = path.join(workspaceRoot, config.output.json)
    const htmlPath = jsonPath.endsWith('.json')
      ? jsonPath.slice(0, -5) + '.html'
      : jsonPath + '.html'

    fs.writeFileSync(mdPath, renderMarkdown(report))
    fs.writeFileSync(jsonPath, renderJSON(report))
    fs.writeFileSync(htmlPath, renderHTML(report))

    core.info(`Markdown : ${config.output.markdown}`)
    core.info(`JSON     : ${config.output.json}`)
    core.info(`HTML     : ${path.relative(workspaceRoot, htmlPath)}`)
    core.endGroup()

    // ── File annotations — findings appear inline on the PR diff ─────────────
    emitAnnotations(decision)

    // ── Step summary — the quick-view card shown in the Actions UI ────────────
    await writeStepSummary(report)

    // ── PR comment — not yet implemented ──────────────────────────────────────
    if (config.output.prComment) {
      core.warning('output.prComment is set to true but PR comment posting is not yet implemented — no comment will be posted.')
    }

    // ── Outputs ───────────────────────────────────────────────────────────────
    core.setOutput('gate-status', decision.status)
    core.setOutput('report-path', mdPath)
    core.setOutput('json-report-path', jsonPath)
    core.setOutput('html-report-path', htmlPath)
    core.setOutput('findings-count', String(decision.validatedFindings.length))

    // ── Blocking ──────────────────────────────────────────────────────────────
    if (shouldBlock(config.mode, decision.status)) {
      core.setFailed(`Test quality gate: ${decision.status.toUpperCase()} — ${decision.reason}`)
    }
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error))
  }
}

// ---------------------------------------------------------------------------
// Step summary — rendered in the GitHub Actions UI as the "quick view"
// ---------------------------------------------------------------------------

async function writeStepSummary(report: Report): Promise<void> {
  const icon = { green: '🟢', orange: '🟡', red: '🔴' }[report.gateStatus] ?? '⚪'
  const status = report.gateStatus.toUpperCase()
  const confidenceNote = report.gateConfidence === 'low' ? ' _(low confidence)_' : ''

  const inputRows: string[][] = [
    ['Test results', artifactSummaryCell(report.inputs.testResults)],
    ['Coverage', artifactSummaryCell(report.inputs.coverage)],
    ['Requirements', artifactSummaryCell(report.inputs.requirements)],
  ]

  const prodAreas = report.changedAreas.filter((a) => a.fileType === 'production')
  const areaRows: (string | { data: string; header: boolean })[][] = prodAreas.length > 0
    ? [
        [
          { data: 'File', header: true },
          { data: 'Evidence', header: true },
          { data: 'Coverage', header: true },
          { data: 'Critical', header: true },
        ],
        ...prodAreas.map((a) => {
          const cov = a.coveredLines === null
            ? '_no data_'
            : a.changedLineCount === 0
              ? '—'
              : `${computeLineCoveragePct(a.coveredLines.length, a.changedLineCount)}%`
          return [
            `\`${a.file}\``,
            `${a.evidenceScore.basis} (${a.evidenceScore.score})`,
            cov,
            a.isCriticalPath ? '⚠️' : '—',
          ]
        }),
      ]
    : []

  const rulesNote = report.policyRulesApplied.length > 0
    ? report.policyRulesApplied.map((r) => `\`${r}\``).join(', ')
    : '_none — all checks passed_'

  await core.summary
    .addHeading(`${icon} PR Test Quality Gate — ${status}${confidenceNote}`, 2)
    .addRaw(`<blockquote><strong>${escSummary(report.gateReason)}</strong></blockquote>\n\n`)
    .addTable([
      [
        { data: 'PR', header: true },
        { data: 'Confidence', header: true },
        { data: 'Findings', header: true },
        { data: 'Changed files', header: true },
      ],
      [
        `#${report.pr.number} (${report.pr.sha.slice(0, 7)})`,
        report.gateConfidence,
        String(report.findings.length),
        String(report.pr.changedFiles.length),
      ],
    ])
    .addHeading('Inputs', 3)
    .addTable([
      [{ data: 'Artefact', header: true }, { data: 'Status', header: true }],
      ...inputRows,
    ])
    .addRaw(`\n**Policy rules applied:** ${rulesNote}\n\n`)
    .write()

  if (areaRows.length > 0) {
    await core.summary
      .addHeading('Changed Production Files', 3)
      .addTable(areaRows)
      .write()
  }
}

function artifactSummaryCell(detail: { status: string; files: string[] }): string {
  switch (detail.status) {
    case 'found': return `✅ found (${detail.files.length} file(s))`
    case 'not_configured': return '_not configured_'
    case 'not_found': return '⚠️ configured — no files found'
    case 'parse_error': return '❌ parse error'
    case 'empty': return '⚠️ parsed — no data'
    default: return detail.status
  }
}

function escSummary(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---------------------------------------------------------------------------
// File annotations — appear inline on the PR diff in GitHub
// ---------------------------------------------------------------------------

function emitAnnotations(decision: GateDecision): void {
  for (const f of decision.validatedFindings) {
    const props = {
      title: 'Test Quality Gate',
      file: f.evidence.file || undefined,
      startLine: f.evidence.lineRange?.start,
      endLine: f.evidence.lineRange?.end,
    }
    if (f.severity === 'blocking') {
      core.error(f.summary, props)
    } else if (f.severity === 'warning') {
      core.warning(f.summary, props)
    }
  }
}

// ---------------------------------------------------------------------------
// Blocking logic
// ---------------------------------------------------------------------------

function shouldBlock(mode: BlockingMode, status: GateStatus): boolean {
  if (mode === 'block-on-red') return status === 'red'
  if (mode === 'block-on-orange') return status !== 'green'
  return false
}

run()
