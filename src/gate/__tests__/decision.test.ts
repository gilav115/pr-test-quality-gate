/**
 * Tests for src/gate/decision.ts — the central gate engine.
 *
 * applyGatePolicy() is called with fabricated DeterministicChecks and Config
 * objects. No real artefact files or LLM calls are involved. CrewOutput is
 * either null or a hand-crafted object with specific findings.
 *
 * Helper functions:
 *   makeConfig(overrides) — builds a full Config with report-only mode and
 *   all rules disabled; pass rule overrides to test specific policies.
 *
 *   makeArtifacts(testStatus, coverageStatus) — builds an ArtifactInventory
 *   with the given statuses and empty file lists.
 *
 *   makeArea(file, opts) — builds a ChangedArea with sensible defaults;
 *   opts let tests set isCriticalPath, evidenceScore, coveredLines, etc.
 *
 *   makeChecks(overrides) — builds a DeterministicChecks baseline; pass
 *   overrides for changedAreas, failingTests, artifacts, etc.
 *
 * Coverage:
 *   * Red rules: failOnTestFailure, failOnMissingTestResults, minimumChangedLineCoverage
 *   * Orange signals: coverage gaps (hasCoverageGap), critical path with weak evidence
 *   * Absence of evidence does NOT produce orange (absence != finding)
 *   * Green summary includes passing test count
 *   * Confidence tiers: low / medium / high
 *   * Evidence validation: crew findings without evidence.file are stripped
 */
import { applyGatePolicy } from '../decision'
import { Config, DeterministicChecks, ChangedArea, EvidenceBasis, ArtifactInventory, TestResult } from '../../types'

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeConfig(overrides: Partial<Config['rules']> = {}): Config {
  return {
    version: 1,
    mode: 'report-only',
    inputs: { testResults: {}, coverage: {}, requirements: [], testFiles: [] },
    risk: { criticalPaths: [], ignorePaths: [] },
    rules: {
      failOnTestFailure: true,
      failOnMissingTestResults: false,
      failOnMissingCoverage: false,
      requireTestEvidenceForProductionChanges: false,
      warnOnWeakAssertions: false,
      warnOnPoorTestability: false,
      minimumChangedLineCoverage: null,
      missingCoverageWithThreshold: 'warn',
      ...overrides,
    },
    crew: {
      enabled: false,
      provider: 'openai',
      defaultModel: 'gpt-4o-mini',
      changeAndRiskMapper: { enabled: false },
      testEvidenceAnalyst: { enabled: false },
      codeAndTestQualityReviewer: { enabled: false },
    },
    output: { markdown: 'report.md', json: 'report.json', prComment: false, prCommentUpdateExisting: false },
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

function makeArea(
  file: string,
  opts: {
    fileType?: ChangedArea['fileType']
    isCriticalPath?: boolean
    basis?: EvidenceBasis
    score?: number
    hasCoverageGap?: boolean
    coveredLines?: number[] | null
    changedLineCount?: number
  } = {},
): ChangedArea {
  return {
    file,
    lineRange: { start: 1, end: 10 },
    changedLineCount: opts.changedLineCount ?? 10,
    riskTags: [],
    isCriticalPath: opts.isCriticalPath ?? false,
    fileType: opts.fileType ?? 'production',
    hasTestEvidence: false,
    coveredLines: opts.coveredLines ?? null,
    evidenceScore: {
      score: opts.score ?? 0,
      basis: opts.basis ?? 'none',
      facts: [],
      assumptions: [],
      gaps: [],
      hasCoverageGap: opts.hasCoverageGap ?? false,
      hasRelatedTestsInResults: false,
    },
  }
}

function makeChecks(
  overrides: Partial<DeterministicChecks> = {},
): DeterministicChecks {
  return {
    changedAreas: [],
    artifacts: makeArtifacts(),
    testResults: [],
    coverageMap: {},
    productionChangesWithoutTests: [],
    criticalPathsChanged: [],
    failingTests: [],
    skippedTests: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('applyGatePolicy', () => {
  describe('red status', () => {
    it('goes red when failOnTestFailure and tests are failing', () => {
      const failingTest: TestResult = { name: 'it fails', classname: 'FooSpec', status: 'failed' }
      const checks = makeChecks({
        artifacts: makeArtifacts('found'),
        failingTests: [failingTest],
        testResults: [failingTest],
      })

      const decision = applyGatePolicy(checks, makeConfig({ failOnTestFailure: true }), null)
      expect(decision.status).toBe('red')
      expect(decision.reason).toContain('failed')
    })

    it('does NOT go red on failing tests when failOnTestFailure is false', () => {
      const failingTest: TestResult = { name: 'it fails', classname: 'FooSpec', status: 'failed' }
      const checks = makeChecks({
        artifacts: makeArtifacts('found'),
        failingTests: [failingTest],
        testResults: [failingTest],
      })

      const decision = applyGatePolicy(checks, makeConfig({ failOnTestFailure: false }), null)
      expect(decision.status).not.toBe('red')
    })

    it('goes red when failOnMissingTestResults and test results absent', () => {
      const checks = makeChecks({ artifacts: makeArtifacts('not_configured') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({ failOnTestFailure: false, failOnMissingTestResults: true }),
        null,
      )
      expect(decision.status).toBe('red')
    })

    it('goes red when minimumChangedLineCoverage threshold is breached', () => {
      const area = makeArea('src/foo.ts', {
        changedLineCount: 10,
        coveredLines: [1, 2], // 20% — below threshold of 80
      })
      const checks = makeChecks({
        changedAreas: [area],
        artifacts: makeArtifacts('not_configured', 'found'),
      })

      const decision = applyGatePolicy(
        checks,
        makeConfig({ minimumChangedLineCoverage: 80 }),
        null,
      )
      expect(decision.status).toBe('red')
    })
  })

  describe('orange status', () => {
    it('goes orange when coverage gap finding exists', () => {
      const area = makeArea('src/foo.ts', { hasCoverageGap: true })
      const checks = makeChecks({
        changedAreas: [area],
        artifacts: makeArtifacts('not_configured', 'found'),
      })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.status).toBe('orange')
      expect(decision.validatedFindings.some((f) => f.id.startsWith('det-cov-gap-'))).toBe(true)
    })

    it('goes orange when critical path area has weak evidence', () => {
      const area = makeArea('src/auth/login.ts', {
        isCriticalPath: true,
        basis: 'weak',
        score: 20,
      })
      const checks = makeChecks({ changedAreas: [area] })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.status).toBe('orange')
    })

    it('does NOT go orange for production files with no data (absence ≠ finding)', () => {
      const area = makeArea('src/utils/format.ts', {
        basis: 'none',
        score: 0,
        isCriticalPath: false,
        hasCoverageGap: false,
      })
      const checks = makeChecks({ changedAreas: [area] })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      // No evidence of a problem, just no data
      expect(decision.status).toBe('green')
    })
  })

  describe('green status', () => {
    it('is green when no findings exist and no rules trigger', () => {
      const checks = makeChecks()
      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.status).toBe('green')
    })

    it('includes passing test count in green reason', () => {
      const checks = makeChecks({
        artifacts: makeArtifacts('found'),
        testResults: [
          { name: 't1', classname: 'Foo', status: 'passed' },
          { name: 't2', classname: 'Foo', status: 'passed' },
        ],
      })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.status).toBe('green')
      expect(decision.reason).toContain('2 test(s) passing')
    })
  })

  describe('gate confidence', () => {
    it('is low when no artefacts are present and there are production changes', () => {
      const checks = makeChecks({ changedAreas: [makeArea('src/foo.ts')] })
      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.confidence).toBe('low')
    })

    it('is medium when at least one artefact type is present', () => {
      const area = makeArea('src/foo.ts', { basis: 'moderate', score: 40 })
      const checks = makeChecks({
        changedAreas: [area],
        artifacts: makeArtifacts('found', 'not_configured'),
      })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.confidence).toBe('medium')
    })

    it('is high when worst area is strong+ and both artefact types present', () => {
      const area = makeArea('src/foo.ts', { basis: 'proven', score: 80 })
      const checks = makeChecks({
        changedAreas: [area],
        artifacts: makeArtifacts('found', 'found'),
      })

      const decision = applyGatePolicy(checks, makeConfig(), null)
      expect(decision.confidence).toBe('high')
    })
  })

  describe('failOnMissingCoverage', () => {
    it('goes red when failOnMissingCoverage and coverage absent', () => {
      const checks = makeChecks({ artifacts: makeArtifacts('not_configured', 'not_configured') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({ failOnTestFailure: false, failOnMissingCoverage: true }),
        null,
      )
      expect(decision.status).toBe('red')
      expect(decision.policyRulesApplied).toContain('failOnMissingCoverage')
    })

    it('does not go red when failOnMissingCoverage but coverage is found', () => {
      const checks = makeChecks({ artifacts: makeArtifacts('not_configured', 'found') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({ failOnTestFailure: false, failOnMissingCoverage: true }),
        null,
      )
      expect(decision.status).not.toBe('red')
    })
  })

  describe('missingCoverageWithThreshold', () => {
    it('goes red when threshold set, coverage absent, and policy is fail', () => {
      const checks = makeChecks({ artifacts: makeArtifacts('not_configured', 'not_configured') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({
          failOnTestFailure: false,
          minimumChangedLineCoverage: 80,
          missingCoverageWithThreshold: 'fail',
        }),
        null,
      )
      expect(decision.status).toBe('red')
      expect(decision.policyRulesApplied).toContain('missingCoverageWithThreshold')
    })

    it('goes orange when threshold set, coverage absent, and policy is warn', () => {
      const checks = makeChecks({ artifacts: makeArtifacts('not_configured', 'not_configured') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({
          failOnTestFailure: false,
          minimumChangedLineCoverage: 80,
          missingCoverageWithThreshold: 'warn',
        }),
        null,
      )
      expect(decision.status).toBe('orange')
      expect(decision.policyRulesApplied).toContain('missingCoverageWithThreshold:warn')
    })
  })

  describe('requireTestEvidenceForProductionChanges', () => {
    it('goes orange when production file has no related tests and test results are found', () => {
      const area = makeArea('src/utils/format.ts') // facts = [] by default → no 'related test' entry
      const checks = makeChecks({
        changedAreas: [area],
        artifacts: makeArtifacts('found'),
      })
      const decision = applyGatePolicy(
        checks,
        makeConfig({ requireTestEvidenceForProductionChanges: true }),
        null,
      )
      expect(decision.status).toBe('orange')
      expect(decision.policyRulesApplied).toContain('requireTestEvidenceForProductionChanges')
    })

    it('does not fire when test results are not found', () => {
      const area = makeArea('src/utils/format.ts')
      const checks = makeChecks({ changedAreas: [area], artifacts: makeArtifacts('not_configured') })
      const decision = applyGatePolicy(
        checks,
        makeConfig({ requireTestEvidenceForProductionChanges: true }),
        null,
      )
      // No test results found → rule cannot fire (absence ≠ finding)
      expect(decision.policyRulesApplied).not.toContain('requireTestEvidenceForProductionChanges')
    })
  })

  describe('evidence validation', () => {
    it('strips crew findings that have no evidence.file', () => {
      const checks = makeChecks()
      const crew = {
        changeMapper: {
          riskMap: {},
          findings: [{
            id: 'cm-1',
            type: 'evidence-based' as const,
            severity: 'blocking' as const,
            summary: 'No file ref',
            evidence: { file: '' },
          }],
        },
        evidenceAnalyst: { findings: [] },
        qualityReviewer: { findings: [] },
      }

      const decision = applyGatePolicy(checks, makeConfig(), crew)
      expect(decision.strippedFindings).toHaveLength(1)
      expect(decision.validatedFindings).toHaveLength(0)
    })

    it('does NOT strip test-failure findings that have no file path (classname-only JUnit)', () => {
      // Maven / most Python runners emit classname but no file path.
      // A test failure is the strongest fact the action has — it must stay visible.
      const failingTest: TestResult = { name: 'it explodes', classname: 'com.example.FooTest', status: 'failed' }
      const checks = makeChecks({
        artifacts: makeArtifacts('found'),
        failingTests: [failingTest],
        testResults: [failingTest],
      })
      const decision = applyGatePolicy(checks, makeConfig({ failOnTestFailure: true }), null)
      // finding should be in validatedFindings, not stripped
      const failFinding = decision.validatedFindings.find((f) => f.id.startsWith('det-fail-'))
      expect(failFinding).toBeDefined()
      expect(decision.strippedFindings.some((f) => f.id.startsWith('det-fail-'))).toBe(false)
    })

    it('does NOT strip skipped-test findings that have no file path', () => {
      const skippedTest: TestResult = { name: 'it is skipped', classname: 'com.example.FooTest', status: 'skipped' }
      const checks = makeChecks({
        artifacts: makeArtifacts('found'),
        skippedTests: [skippedTest],
        testResults: [skippedTest],
      })
      const decision = applyGatePolicy(checks, makeConfig(), null)
      const skipFinding = decision.validatedFindings.find((f) => f.id.startsWith('det-skip-'))
      expect(skipFinding).toBeDefined()
      expect(decision.strippedFindings.some((f) => f.id.startsWith('det-skip-'))).toBe(false)
    })
  })
})
