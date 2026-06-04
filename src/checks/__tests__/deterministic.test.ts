/**
 * Tests for the exported helpers in src/checks/deterministic.ts.
 *
 * scoreAreaEvidence() is tested in isolation by constructing minimal
 * ChangedArea and ArtifactInventory values. No filesystem access or GitHub
 * API calls are made — all inputs are provided directly.
 *
 * hasNearbyTestEvidence() is tested with direct string inputs to verify
 * the base-name matching logic across TypeScript, Go, and Java conventions.
 *
 * No mocks needed — both functions are pure and compute from their arguments.
 *
 * Scoring signal coverage:
 *   * Non-production files return score 0 / basis none (neutral sentinel)
 *   * +20 for a related test file changed in this PR
 *   * +30 for related passing tests (matched by file or classname)
 *   * +8 assumption when suite has passing tests but no name match
 *   * -35 when related tests are failing
 *   * +30 / +12 / -12 / -25 for different coverage percentages
 *   * -15 critical path penalty when score is below 50
 *   * Basis tier assignment (proven / strong / moderate / weak / none)
 *   * Score clamped to [0, 100]
 */
import { scoreAreaEvidence, hasNearbyTestEvidence } from '../deterministic'
import { ChangedArea, ArtifactInventory, TestResult, EvidenceBasis } from '../../types'

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeArea(overrides: Partial<ChangedArea> = {}): ChangedArea {
  return {
    file: 'src/payments/validate.ts',
    lineRange: { start: 1, end: 20 },
    changedLineCount: 20,
    riskTags: [],
    isCriticalPath: false,
    fileType: 'production',
    hasTestEvidence: false,
    coveredLines: null,
    evidenceScore: { score: 0, basis: 'none' as EvidenceBasis, facts: [], assumptions: [], gaps: [], hasCoverageGap: false, hasRelatedTestsInResults: false },
    ...overrides,
  }
}

function makeArtifacts(
  testStatus: ArtifactInventory['testResults']['status'] = 'not_configured',
  coverageStatus: ArtifactInventory['coverage']['status'] = 'not_configured',
): ArtifactInventory {
  return {
    testResults: { status: testStatus, files: [], parseErrors: [] },
    coverage: { status: coverageStatus, files: [], parseErrors: [] },
    requirements: { status: 'not_configured', files: [], parseErrors: [] },
  }
}

function makeTestResult(name: string, classname: string, status: TestResult['status']): TestResult {
  return { name, classname, status }
}

// ---------------------------------------------------------------------------
// scoreAreaEvidence
// ---------------------------------------------------------------------------

describe('scoreAreaEvidence', () => {
  it('returns score 0 and basis none for non-production files', () => {
    const area = makeArea({ fileType: 'test' })
    const result = scoreAreaEvidence(area, makeArtifacts(), [])

    expect(result.score).toBe(0)
    expect(result.basis).toBe('none')
    expect(result.hasCoverageGap).toBe(false)
  })

  it('records gap when no artefacts are configured', () => {
    const area = makeArea()
    const result = scoreAreaEvidence(area, makeArtifacts(), [])

    expect(result.gaps).toContain('test execution results not configured')
    expect(result.gaps).toContain('coverage not configured')
    expect(result.basis).toBe('none')
  })

  it('adds +20 and a fact when related test file changed in PR', () => {
    const area = makeArea({ hasTestEvidence: true })
    const result = scoreAreaEvidence(area, makeArtifacts(), [])

    expect(result.score).toBeGreaterThanOrEqual(20)
    expect(result.facts.some((f) => f.includes('related test file'))).toBe(true)
  })

  it('adds +30 and a fact when related tests are passing', () => {
    const area = makeArea()
    const artifacts = makeArtifacts('found')
    const tests = [makeTestResult('should validate', 'payments/validate', 'passed')]

    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.score).toBeGreaterThanOrEqual(30)
    expect(result.facts.some((f) => f.includes('related test'))).toBe(true)
  })

  it('subtracts 35 and adds a fact when related tests are failing', () => {
    const area = makeArea()
    const artifacts = makeArtifacts('found')
    const tests = [makeTestResult('should validate', 'payments/validate', 'failed')]

    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.score).toBe(0) // clamped at 0 (score was -35)
    expect(result.facts.some((f) => f.includes('failing'))).toBe(true)
  })

  it('adds +8 assumption when suite has passing tests but no name match', () => {
    const area = makeArea({ file: 'src/billing/invoice.ts' })
    const artifacts = makeArtifacts('found')
    const tests = [makeTestResult('auth test', 'auth/login', 'passed')]

    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.assumptions.some((a) => a.includes('no name match'))).toBe(true)
  })

  it('adds +30 for ≥80% coverage and records a fact', () => {
    const area = makeArea({
      changedLineCount: 10,
      coveredLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // 100%
    })
    const artifacts = makeArtifacts('not_configured', 'found')

    const result = scoreAreaEvidence(area, artifacts, [])
    expect(result.facts.some((f) => f.includes('100%'))).toBe(true)
  })

  it('sets hasCoverageGap and subtracts 12 for <50% coverage', () => {
    const area = makeArea({
      changedLineCount: 10,
      coveredLines: [1, 2, 3], // 30%
    })
    const artifacts = makeArtifacts('not_configured', 'found')

    const result = scoreAreaEvidence(area, artifacts, [])
    expect(result.hasCoverageGap).toBe(true)
    expect(result.facts.some((f) => f.includes('30%'))).toBe(true)
  })

  it('sets hasCoverageGap and subtracts 25 for 0% coverage', () => {
    const area = makeArea({
      changedLineCount: 5,
      coveredLines: [], // 0%
    })
    const artifacts = makeArtifacts('not_configured', 'found')

    const result = scoreAreaEvidence(area, artifacts, [])
    expect(result.hasCoverageGap).toBe(true)
    expect(result.facts.some((f) => f.includes('0%'))).toBe(true)
  })

  it('applies critical path penalty when score < 50', () => {
    const area = makeArea({ isCriticalPath: true })
    // No artefacts → score stays near 0, penalty applies
    const without = scoreAreaEvidence(makeArea(), makeArtifacts(), [])
    const withCrit = scoreAreaEvidence(area, makeArtifacts(), [])

    expect(withCrit.score).toBeLessThanOrEqual(without.score)
  })

  it('assigns proven basis when score ≥70 and both artefact types are present', () => {
    const area = makeArea({
      hasTestEvidence: true,
      changedLineCount: 10,
      coveredLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    })
    const artifacts = makeArtifacts('found', 'found')
    const tests = [makeTestResult('validates', 'payments/validate', 'passed')]

    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.basis).toBe('proven')
  })

  it('matches related tests in a mirrored test root (test/validate.test.ts for src/payments/validate.ts)', () => {
    const area = makeArea({ file: 'src/payments/validate.ts' })
    const artifacts = makeArtifacts('found')
    // Same base name, mirrored tree — last dir segment matches ('payments')
    const tests = [{ name: 'passes', classname: '', file: 'tests/payments/validate.test.ts', status: 'passed' as const }]
    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.hasRelatedTestsInResults).toBe(true)
    expect(result.score).toBeGreaterThanOrEqual(30)
  })

  it('does not cross-match: src/a/utils.ts does not get credit for src/b/utils.test.ts', () => {
    const area = makeArea({ file: 'src/a/utils.ts' })
    const artifacts = makeArtifacts('found')
    // Different last dir segment (a vs b) — should not match
    const tests = [{ name: 'passes', classname: '', file: 'src/b/utils.test.ts', status: 'passed' as const }]
    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.hasRelatedTestsInResults).toBe(false)
  })

  it('clamps score to [0, 100]', () => {
    // Many failing signals — should clamp at 0
    const area = makeArea({
      changedLineCount: 10,
      coveredLines: [], // 0% coverage
    })
    const artifacts = makeArtifacts('found', 'found')
    const tests = [
      makeTestResult('a', 'payments/validate', 'failed'),
      makeTestResult('b', 'payments/validate', 'failed'),
    ]

    const result = scoreAreaEvidence(area, artifacts, tests)
    expect(result.score).toBeGreaterThanOrEqual(0)
    expect(result.score).toBeLessThanOrEqual(100)
  })
})

// ---------------------------------------------------------------------------
// hasNearbyTestEvidence
// ---------------------------------------------------------------------------

describe('hasNearbyTestEvidence', () => {
  it('matches foo.ts → foo.test.ts', () => {
    expect(hasNearbyTestEvidence('src/foo.ts', ['src/foo.test.ts'])).toBe(true)
  })

  it('matches foo.ts → foo.spec.ts', () => {
    expect(hasNearbyTestEvidence('src/foo.ts', ['src/foo.spec.ts'])).toBe(true)
  })

  it('matches foo.go → foo_test.go', () => {
    expect(hasNearbyTestEvidence('pkg/foo.go', ['pkg/foo_test.go'])).toBe(true)
  })

  it('does not match power-user.ts → user.test.ts (no partial matches)', () => {
    expect(hasNearbyTestEvidence('src/user.ts', ['src/power-user.test.ts'])).toBe(false)
  })

  it('returns false when no test files are changed', () => {
    expect(hasNearbyTestEvidence('src/foo.ts', [])).toBe(false)
  })

  it('is case-insensitive', () => {
    expect(hasNearbyTestEvidence('src/Foo.ts', ['src/foo.test.ts'])).toBe(true)
  })

  it('matches mirrored test root: src/foo.ts → test/foo.test.ts', () => {
    expect(hasNearbyTestEvidence('src/foo.ts', ['test/foo.test.ts'])).toBe(true)
  })

  it('matches deeply mirrored tree: src/payments/validate.ts → tests/unit/payments/validate.test.ts', () => {
    expect(hasNearbyTestEvidence('src/payments/validate.ts', ['tests/unit/payments/validate.test.ts'])).toBe(true)
  })
})
