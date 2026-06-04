import { GateDecision, GateStatus, GateConfidence, EvidenceBasis, Finding, DeterministicChecks, Config, CrewOutput } from '../types'

// ---------------------------------------------------------------------------
// Local types
// ---------------------------------------------------------------------------

interface PolicyViolation {
  rule: string
  reason: string
}

interface OrangeConcern {
  description: string
  rule: string
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Central gate engine. Collects findings from deterministic checks and (optionally)
 * the AI crew, strips any finding that lacks an evidence reference, applies all
 * configured policy rules, and returns the final verdict.
 *
 * The gate is deterministic: given the same inputs and config it always produces
 * the same verdict. The AI crew adds qualitative findings; the gate engine does not
 * reason, it only enforces policy against validated evidence.
 */
export function applyGatePolicy(
  checks: DeterministicChecks,
  config: Config,
  crew: CrewOutput | null,
  crewFailed = false,
): GateDecision {
  const allFindings = collectFindings(checks, crew)
  const { validatedFindings, strippedFindings } = validateEvidence(allFindings)
  const confidence = computeConfidence(checks, crewFailed)
  const shared = { validatedFindings, strippedFindings, confidence }

  const violation = findRedViolation(checks, config.rules)
  if (violation) {
    return decide('red', violation.reason, [violation.rule], shared)
  }

  const concerns = collectOrangeConcerns(validatedFindings, checks, config.rules)
  if (concerns.length > 0) {
    const reason = `Evidence is incomplete or uncertain: ${concerns.map((c) => c.description).join('; ')}.`
    return decide('orange', reason, concerns.map((c) => c.rule), shared)
  }

  return decide('green', buildGreenSummary(checks), [], shared)
}

function decide(
  status: GateStatus,
  reason: string,
  policyRulesApplied: string[],
  shared: { validatedFindings: Finding[]; strippedFindings: Finding[]; confidence: GateConfidence },
): GateDecision {
  return { status, reason, policyRulesApplied, ...shared }
}

// ---------------------------------------------------------------------------
// Red rule checks — evaluated in priority order, first match wins
// ---------------------------------------------------------------------------

function findRedViolation(checks: DeterministicChecks, rules: Config['rules']): PolicyViolation | null {
  return (
    checkTestFailures(checks, rules) ??
    checkMissingTestResults(checks, rules) ??
    checkMissingCoverage(checks, rules) ??
    checkLineCoverageThreshold(checks, rules)
  )
}

function checkTestFailures(checks: DeterministicChecks, rules: Config['rules']): PolicyViolation | null {
  if (!rules.failOnTestFailure) return null
  if (checks.artifacts.testResults.status !== 'found') return null
  if (checks.failingTests.length === 0) return null

  const names = checks.failingTests.slice(0, 3).map((t) => t.name).join(', ')
  const overflow = checks.failingTests.length > 3 ? ` (+${checks.failingTests.length - 3} more)` : ''
  return {
    rule: 'failOnTestFailure',
    reason: `${checks.failingTests.length} test(s) failed in the current run: ${names}${overflow}.`,
  }
}

function checkMissingTestResults(checks: DeterministicChecks, rules: Config['rules']): PolicyViolation | null {
  if (!rules.failOnMissingTestResults) return null
  if (checks.artifacts.testResults.status === 'found') return null
  return { rule: 'failOnMissingTestResults', reason: 'Test result artefacts were required by policy but not found.' }
}

function checkMissingCoverage(checks: DeterministicChecks, rules: Config['rules']): PolicyViolation | null {
  if (!rules.failOnMissingCoverage) return null
  if (checks.artifacts.coverage.status === 'found') return null
  return { rule: 'failOnMissingCoverage', reason: 'Coverage artefacts were required by policy but not found.' }
}

function checkLineCoverageThreshold(checks: DeterministicChecks, rules: Config['rules']): PolicyViolation | null {
  const threshold = rules.minimumChangedLineCoverage
  if (threshold === null) return null

  if (checks.artifacts.coverage.status !== 'found') {
    if (rules.missingCoverageWithThreshold !== 'fail') return null
    return {
      rule: 'missingCoverageWithThreshold',
      reason: `minimumChangedLineCoverage is ${threshold}% but no coverage artefact was found.`,
    }
  }

  const below = checks.changedAreas.filter((a) => {
    if (a.fileType !== 'production' || !a.coveredLines || a.changedLineCount === 0) return false
    return computeLineCoveragePct(a.coveredLines.length, a.changedLineCount) < threshold
  })

  if (below.length === 0) return null
  return {
    rule: 'minimumChangedLineCoverage',
    reason: `Changed line coverage below ${threshold}% threshold in: ${below.map((a) => a.file).join(', ')}.`,
  }
}

// ---------------------------------------------------------------------------
// Orange signal collection
// ---------------------------------------------------------------------------

function collectOrangeConcerns(
  validatedFindings: Finding[],
  checks: DeterministicChecks,
  rules: Config['rules'],
): OrangeConcern[] {
  const concerns: OrangeConcern[] = []

  // Coverage threshold set but no data available — treated as a warning
  if (
    rules.minimumChangedLineCoverage !== null &&
    checks.artifacts.coverage.status !== 'found' &&
    rules.missingCoverageWithThreshold === 'warn'
  ) {
    concerns.push({
      description: `minimumChangedLineCoverage is ${rules.minimumChangedLineCoverage}% but coverage evidence was not supplied to this run`,
      rule: 'missingCoverageWithThreshold:warn',
    })
  }

  const coverageGaps = validatedFindings.filter(isCoverageGapFinding)
  if (coverageGaps.length > 0) {
    concerns.push({
      description:
        `${coverageGaps.length} file(s) with coverage gaps in changed lines: ` +
        coverageGaps.slice(0, 3).map((f) => f.evidence.file).join(', '),
      rule: 'coverageGapInChangedLines',
    })
  }

  const critPathGaps = validatedFindings.filter(isCriticalPathFinding)
  if (critPathGaps.length > 0) {
    concerns.push({
      description:
        `critical path change(s) with insufficient evidence: ` +
        critPathGaps.slice(0, 3).map((f) => f.evidence.file).join(', '),
      rule: 'criticalPathEvidenceGap',
    })
  }

  if (rules.requireTestEvidenceForProductionChanges && checks.artifacts.testResults.status === 'found') {
    const noRelatedTests = checks.changedAreas.filter(
      (a) => a.fileType === 'production' && !a.evidenceScore.hasRelatedTestsInResults,
    )
    if (noRelatedTests.length > 0) {
      concerns.push({
        description:
          `production files with no related tests in results: ` +
          noRelatedTests.slice(0, 3).map((a) => a.file).join(', '),
        rule: 'requireTestEvidenceForProductionChanges',
      })
    }
  }

  const blockingCrewFindings = validatedFindings.filter(
    (f) => f.type === 'evidence-based' && f.severity === 'blocking',
  )
  if (blockingCrewFindings.length > 0) {
    concerns.push({
      description: `${blockingCrewFindings.length} validated crew finding(s) require attention`,
      rule: 'crewBlockingFindings',
    })
  }

  const riskFindings = validatedFindings.filter((f) => f.type === 'evidence-based-risk')
  if (riskFindings.length > 0) {
    concerns.push({
      description: `${riskFindings.length} weak evidence area(s) identified`,
      rule: 'evidenceBasedRisk',
    })
  }

  return concerns
}

// ---------------------------------------------------------------------------
// Finding category predicates
// ---------------------------------------------------------------------------

function isCoverageGapFinding(f: Finding): boolean {
  return f.id.startsWith('det-cov-gap-')
}

function isCriticalPathFinding(f: Finding): boolean {
  return f.id.startsWith('det-crit-gap-')
}

// ---------------------------------------------------------------------------
// Evidence validation
// ---------------------------------------------------------------------------

/**
 * Validates that each finding carries sufficient evidence before it can influence
 * the gate verdict. Findings of type `unknown` and `informational` pass through
 * unconditionally (they cannot block). All other findings require a non-empty
 * `evidence.file` reference; those without one are stripped and logged separately.
 *
 * Exception: verified-execution facts (test failures and skips, identified by the
 * `det-fail-` and `det-skip-` id prefixes) are never stripped. A test failure is
 * the strongest fact the action can have — classname-only test runners (JUnit via
 * Maven, many Python runners) do not emit file paths, but the failure is still real
 * and must remain visible in the report and step summary.
 */
function validateEvidence(
  findings: Finding[],
): { validatedFindings: Finding[]; strippedFindings: Finding[] } {
  const validatedFindings: Finding[] = []
  const strippedFindings: Finding[] = []

  for (const f of findings) {
    const isVerifiedExecution = f.id.startsWith('det-fail-') || f.id.startsWith('det-skip-')
    if (
      f.evidence.file.length > 0 ||
      f.type === 'unknown' ||
      f.type === 'informational' ||
      isVerifiedExecution
    ) {
      validatedFindings.push(f)
    } else {
      strippedFindings.push(f)
    }
  }

  return { validatedFindings, strippedFindings }
}

// ---------------------------------------------------------------------------
// Confidence computation
// ---------------------------------------------------------------------------

function computeConfidence(checks: DeterministicChecks, crewFailed: boolean): GateConfidence {
  const hasTests = checks.artifacts.testResults.status === 'found'
  const hasCoverage = checks.artifacts.coverage.status === 'found'

  const productionAreas = checks.changedAreas.filter((a) => a.fileType === 'production')
  if (productionAreas.length === 0) {
    // No production changes scored — stray artefacts don't justify high confidence
    return 'medium'
  }

  const basisOrder: EvidenceBasis[] = ['none', 'weak', 'moderate', 'strong', 'proven']
  const worstBasis = productionAreas.reduce<EvidenceBasis>(
    (worst, area) =>
      basisOrder.indexOf(area.evidenceScore.basis) < basisOrder.indexOf(worst)
        ? area.evidenceScore.basis
        : worst,
    'proven',
  )

  if ((worstBasis === 'proven' || worstBasis === 'strong') && hasTests && hasCoverage) {
    return crewFailed ? 'medium' : 'high'
  }
  if (hasTests || hasCoverage) return 'medium'
  return 'low'
}

/** Shared rounding used by both threshold decisions and report rendering. */
export function computeLineCoveragePct(covered: number, total: number): number {
  if (total === 0) return 0
  return Math.round((covered / total) * 100)
}

// ---------------------------------------------------------------------------
// Finding collection
// ---------------------------------------------------------------------------

/**
 * Assembles findings from deterministic checks and (optionally) the AI crew.
 *
 * Findings are generated only when evidence specifically shows a problem:
 *   * Test failures and skips (from test result artefacts)
 *   * Coverage gaps (coverage present and changed lines < 50% covered)
 *   * Critical path areas with weak or no evidence
 *
 * Absence of evidence is not a finding — it is recorded as a gap in the score
 * and visible in the report's Changed Areas table, but it never triggers orange.
 * This design minimises false positives for teams that have not yet wired up
 * all artefact inputs.
 */
function collectFindings(checks: DeterministicChecks, crew: CrewOutput | null): Finding[] {
  const findings: Finding[] = []

  // Hard facts: test execution failures
  for (const t of checks.failingTests) {
    // Only use t.file as the evidence path when it actually looks like a file path.
    // A classname like "AuthService" is not a workspace path and would produce a
    // broken annotation and a misleading evidence reference in the report.
    const evidenceFile = t.file && t.file.includes('/') ? t.file : ''
    findings.push({
      id: `det-fail-${t.classname}-${t.name}`,
      type: 'evidence-based',
      severity: 'blocking',
      summary: `Test failed: ${t.classname} — ${t.name}`,
      evidence: { file: evidenceFile, testCase: t.name },
    })
  }

  // Soft facts: skipped tests
  for (const t of checks.skippedTests) {
    const evidenceFile = t.file && t.file.includes('/') ? t.file : ''
    findings.push({
      id: `det-skip-${t.classname}-${t.name}`,
      type: 'evidence-based-risk',
      severity: 'warning',
      summary: `Test skipped: ${t.classname} — ${t.name}`,
      evidence: { file: evidenceFile, testCase: t.name },
    })
  }

  // Score-based findings for production areas
  for (const area of checks.changedAreas) {
    if (area.fileType !== 'production') continue
    const { basis, score, facts } = area.evidenceScore

    if (area.evidenceScore.hasCoverageGap) {
      const covFact = facts.find((f) => f.includes('% of changed lines') || f.startsWith('0% coverage'))
      findings.push({
        id: `det-cov-gap-${area.file}`,
        type: 'evidence-based',
        severity: 'warning',
        summary: `Coverage gap in changed lines: ${area.file}${covFact ? ` — ${covFact}` : ''}`,
        evidence: { file: area.file, lineRange: area.lineRange },
      })
    }

    if (area.isCriticalPath && (basis === 'weak' || basis === 'none')) {
      findings.push({
        id: `det-crit-gap-${area.file}`,
        type: 'evidence-based-risk',
        severity: 'blocking',
        summary: `Critical path changed with ${basis} evidence (score: ${score}): ${area.file}`,
        evidence: { file: area.file, lineRange: area.lineRange },
      })
    }
  }

  if (crew) {
    // Namespace crew ids on ingest to prevent collision with deterministic 'det-' prefixes.
    // A crew finding with id 'det-cov-gap-...' would otherwise be miscategorised by
    // the isCoverageGapFinding / isCriticalPathFinding predicates.
    findings.push(
      ...crew.changeMapper.findings.map((f) => ({ ...f, id: f.id.startsWith('cm-') ? f.id : `cm-${f.id}` })),
      ...crew.evidenceAnalyst.findings.map((f) => ({ ...f, id: f.id.startsWith('ea-') ? f.id : `ea-${f.id}` })),
      ...crew.qualityReviewer.findings.map((f) => ({ ...f, id: f.id.startsWith('qr-') ? f.id : `qr-${f.id}` })),
    )
  }

  return findings
}

// ---------------------------------------------------------------------------
// Green summary
// ---------------------------------------------------------------------------

function buildGreenSummary(checks: DeterministicChecks): string {
  const parts = ['available evidence supports acceptable testing for the change']
  if (checks.artifacts.testResults.status === 'found') {
    const passing = checks.testResults.filter((t) => t.status === 'passed').length
    parts.push(`${passing} test(s) passing`)
  }
  if (checks.artifacts.coverage.status === 'found') {
    const prodAreas = checks.changedAreas.filter((a) => a.fileType === 'production' && a.coveredLines !== null && a.changedLineCount > 0)
    if (prodAreas.length > 0) {
      const totalChanged = prodAreas.reduce((s, a) => s + a.changedLineCount, 0)
      const totalCovered = prodAreas.reduce((s, a) => s + (a.coveredLines?.length ?? 0), 0)
      const pct = computeLineCoveragePct(totalCovered, totalChanged)
      parts.push(`${pct}% of changed lines covered`)
    }
  }
  return parts.join(', ') + '.'
}
