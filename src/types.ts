// ─────────────────────────────────────────────────────────────────────────────
// Primitive types and enums
// ─────────────────────────────────────────────────────────────────────────────

/** Final gate verdict for a pull request. Produced by `applyGatePolicy` in `gate/decision.ts`. */
export type GateStatus = 'green' | 'orange' | 'red'

/**
 * How confident the gate is in its verdict given the evidence it was given.
 *
 * * `high` — both test results and coverage data present; worst area is strong or proven
 * * `medium` — at least one artefact type present
 * * `low` — no artefacts; gate is operating on structural signals only
 */
export type GateConfidence = 'high' | 'medium' | 'low'

/**
 * Qualitative tier that summarises how well a production file is covered by
 * the evidence supplied to a run. Derived from the numeric score and which
 * artefact types were present.
 *
 * * `proven` — score ≥70 AND both test results and coverage data present
 * * `strong` — score 55–69
 * * `moderate` — score 35–54
 * * `weak` — score 15–34
 * * `none` — score <15 or no artefacts at all
 *
 * Computed by `scoreAreaEvidence` in `checks/deterministic.ts`.
 */
export type EvidenceBasis = 'proven' | 'strong' | 'moderate' | 'weak' | 'none'

/**
 * Describes how a finding was produced and how much weight it carries.
 *
 * * `evidence-based` — claim is directly observed from supplied artefacts; can block
 * * `evidence-based-risk` — elevated risk inferred from evidence patterns; contributes to orange but cannot block alone
 * * `unknown` — gate cannot verify the claim; passes through without blocking
 * * `informational` — context note; never affects gate status
 */
export type FindingType = 'evidence-based' | 'evidence-based-risk' | 'unknown' | 'informational'

/** How urgently a finding needs attention. `blocking` elevates status; `warning` and `info` are advisory. */
export type FindingSeverity = 'blocking' | 'warning' | 'info'

/** Blocking behaviour of the action. Controlled by `mode` in the config file. */
export type BlockingMode = 'report-only' | 'block-on-red' | 'block-on-orange'

/** LLM provider. Determines which SDK and API key the crew uses. */
export type LLMProvider = 'openai' | 'anthropic'

/** What to do when `minimumChangedLineCoverage` is set but no coverage artefact was found. */
export type MissingCoveragePolicy = 'warn' | 'fail'

/**
 * Tracks why an artefact (test results, coverage, requirements) is absent.
 * Distinguishes a configuration gap from a runtime failure.
 *
 * * `not_configured` — no glob patterns were provided in the config; not expected
 * * `not_found` — patterns were configured but no files matched
 * * `parse_error` — files were found but all failed to parse
 * * `empty` — files parsed but contained no records
 * * `found` — at least one file parsed successfully with records
 */
export type ArtifactStatus = 'not_configured' | 'not_found' | 'parse_error' | 'empty' | 'found'

// ─────────────────────────────────────────────────────────────────────────────
// Risk tagging
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single risk category assigned to a changed file by the Change and Risk Mapper
 * specialist (`crew/changeMapper.ts`). Each file can carry multiple tags.
 *
 * Tags and their meaning:
 * * `validation` — input or parameter validation logic
 * * `authentication` — identity verification (HIGH RISK)
 * * `authorization` — access control and permissions (HIGH RISK)
 * * `persistence` — database or filesystem writes (HIGH RISK)
 * * `api-contract` — public API shape that callers depend on (HIGH RISK)
 * * `error-handling` — catch and recovery paths
 * * `concurrency` — locks, queues, async coordination (HIGH RISK)
 * * `configuration` — app configuration parsing or loading
 * * `external-integration` — third-party API or service calls
 * * `state-transition` — state machine or workflow logic
 * * `data-transformation` — format conversion, mapping, serialisation
 * * `test-only-change` — all changes are in test files; no production risk
 *
 * `isHighRisk` is set automatically by `parseRiskMap` in `crew/responseParser.ts`
 * based on the tag value. Do not set it manually. High-risk tags raise the evidence
 * bar for the Test Evidence Analyst and are highlighted in the gate report.
 */
export interface RiskTag {
  tag:
    | 'validation'
    | 'authentication'
    | 'authorization'
    | 'persistence'
    | 'api-contract'
    | 'error-handling'
    | 'concurrency'
    | 'configuration'
    | 'external-integration'
    | 'state-transition'
    | 'data-transformation'
    | 'test-only-change'
  isHighRisk: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Findings
// ─────────────────────────────────────────────────────────────────────────────

/** An inclusive line range within a file. Both start and end are included. */
export interface LineRange {
  start: number
  end: number
}

/**
 * The evidence that backs a finding. At minimum `file` must be set.
 * Findings without a non-empty `file` are stripped by `validateEvidence` in
 * `gate/decision.ts` before they can influence the gate verdict.
 */
export interface Evidence {
  /** Workspace-relative file path. Must match a file in the PR diff. */
  file: string
  lineRange?: LineRange
  /** Test file that exercises the production code, if known. */
  testFile?: string
  /** Name of the specific test case, if relevant. */
  testCase?: string
  /** Coverage report reference, if relevant. */
  coverageRef?: string
  /** Requirements or design doc reference, if relevant. */
  documentRef?: string
}

/**
 * A single quality concern identified by a deterministic check or AI specialist.
 *
 * Findings flow through three stages:
 * 1. Collected by `collectFindings` in `gate/decision.ts`
 * 2. Validated by `validateEvidence` — stripped if `evidence.file` is empty
 * 3. Applied by `applyGatePolicy` — blocking findings elevate status
 *
 * Deterministic findings have IDs prefixed with `det-`.
 * Crew findings are prefixed by the specialist: `cm-` (change mapper),
 * `ea-` (evidence analyst), `qr-` (quality reviewer).
 */
export interface Finding {
  id: string
  type: FindingType
  severity: FindingSeverity
  summary: string
  evidence: Evidence
}

// ─────────────────────────────────────────────────────────────────────────────
// Evidence scoring
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-production-file evidence score for a single changed area.
 *
 * `score` (0–100) is a weighted sum of verifiable signals computed by
 * `scoreAreaEvidence` in `checks/deterministic.ts`. See that function's JSDoc
 * for the full point table.
 *
 * `basis` is the qualitative tier derived from `score` and artefact availability:
 * see `EvidenceBasis`.
 *
 * `facts` are claims verified directly from supplied artefacts (e.g. "3 related
 * tests passing"). `assumptions` are inferences without direct proof (e.g. "suite
 * has passing tests but no name match"). `gaps` list evidence that was not supplied
 * but would resolve unknowns (e.g. "coverage not configured").
 *
 * `hasCoverageGap` is true when coverage data is present and changed lines are
 * less than 50% covered. It triggers a deterministic orange finding.
 */
export interface AreaEvidenceScore {
  score: number
  basis: EvidenceBasis
  facts: string[]
  assumptions: string[]
  gaps: string[]
  hasCoverageGap: boolean
  /** True when at least one related test was found and passed in the supplied test results. */
  hasRelatedTestsInResults: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// PR diff and changed areas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single changed file in the PR, enriched with evidence signals.
 *
 * Populated by `runDeterministicChecks` in `checks/deterministic.ts`.
 * `riskTags` start empty and are filled in by `runCrew` in `crew/index.ts`
 * after the Change and Risk Mapper specialist runs.
 */
export interface ChangedArea {
  /** Workspace-relative file path, matching the GitHub PR diff. */
  file: string
  /** Bounding line range of all changed hunks (merged). */
  lineRange: LineRange
  /** Exact number of changed lines (sum of hunk lengths). Used for coverage %. */
  changedLineCount: number
  /** Risk categories assigned by the Change and Risk Mapper. Empty until crew runs. */
  riskTags: RiskTag[]
  /** True when the file matches a `criticalPaths` glob in the config. */
  isCriticalPath: boolean
  fileType: 'production' | 'test' | 'config' | 'docs' | 'unknown'
  /** True when a related test file was also changed in this PR. */
  hasTestEvidence: boolean
  /** Line numbers from the coverage report that were executed; null if no coverage data. */
  coveredLines: number[] | null
  /** Computed evidence score for this area. */
  evidenceScore: AreaEvidenceScore
}

// ─────────────────────────────────────────────────────────────────────────────
// Artefacts
// ─────────────────────────────────────────────────────────────────────────────

/** Detail about a single artefact type discovered on disk. */
export interface ArtifactDetail {
  status: ArtifactStatus
  /** Absolute paths of discovered files. */
  files: string[]
  /** Human-readable parse error messages for files that failed. */
  parseErrors: string[]
}

/**
 * Inventory of all artefact types detected for the current run.
 * Built by `detectArtifacts` in `checks/deterministic.ts`.
 */
export interface ArtifactInventory {
  testResults: ArtifactDetail
  coverage: ArtifactDetail
  requirements: ArtifactDetail
}

/**
 * A single parsed test case result. Produced by `parseJUnitXML` in
 * `artefacts/junit.ts` and consumed by `scoreAreaEvidence`.
 */
export interface TestResult {
  name: string
  classname: string
  /** Source file path if the JUnit XML `<testcase>` carries a `file` attribute. */
  file?: string
  status: 'passed' | 'failed' | 'skipped'
  duration?: number
  errorMessage?: string
}

/**
 * Maps workspace-relative file paths to the set of line numbers that were
 * executed at least once. Produced by `parseLCOV` in `artefacts/lcov.ts`
 * and consumed by `runDeterministicChecks`.
 */
export interface CoverageMap {
  [file: string]: Set<number>
}

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic checks result
// ─────────────────────────────────────────────────────────────────────────────

/**
 * All structural signals computed without AI. Produced by `runDeterministicChecks`
 * and passed to both `runCrew` and `applyGatePolicy`.
 */
export interface DeterministicChecks {
  changedAreas: ChangedArea[]
  artifacts: ArtifactInventory
  testResults: TestResult[]
  coverageMap: CoverageMap
  /** Production files that have no related test file changed in this PR. */
  productionChangesWithoutTests: string[]
  /** Production files that match a `criticalPaths` glob. */
  criticalPathsChanged: string[]
  failingTests: TestResult[]
  skippedTests: TestResult[]
}

// ─────────────────────────────────────────────────────────────────────────────
// AI crew output
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Output shape shared by all three AI specialists.
 * `rawResponse` is the unprocessed LLM string, kept for debugging.
 */
export interface SpecialistOutput {
  findings: Finding[]
  rawResponse?: string
}

/**
 * Output of the Change and Risk Mapper specialist (`crew/changeMapper.ts`).
 * Extends `SpecialistOutput` with the per-file risk map that is applied back
 * onto `DeterministicChecks.changedAreas` by `runCrew` in `crew/index.ts`.
 *
 * Keys in `riskMap` are workspace-relative file paths; values are arrays of
 * `RiskTag` objects with `isHighRisk` already set.
 */
export interface ChangeMapperOutput extends SpecialistOutput {
  riskMap: Record<string, RiskTag[]>
}

/**
 * Combined output of the three AI specialists.
 * Null when the crew is disabled or when it fails (the gate always produces
 * a verdict even without crew output).
 */
export interface CrewOutput {
  changeMapper: ChangeMapperOutput
  evidenceAnalyst: SpecialistOutput
  qualityReviewer: SpecialistOutput
}

// ─────────────────────────────────────────────────────────────────────────────
// Gate decision
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The final gate verdict. Produced by `applyGatePolicy` in `gate/decision.ts`.
 *
 * `validatedFindings` are findings that passed evidence validation (non-empty
 * `evidence.file`). These can influence the gate status.
 *
 * `strippedFindings` are findings that were dropped because they lacked an
 * evidence reference. They appear in the report for transparency but do not
 * affect the verdict.
 *
 * `policyRulesApplied` lists the config rule keys that fired, e.g.
 * `['failOnTestFailure', 'minimumChangedLineCoverage']`. Useful for debugging.
 */
export interface GateDecision {
  status: GateStatus
  confidence: GateConfidence
  reason: string
  validatedFindings: Finding[]
  strippedFindings: Finding[]
  policyRulesApplied: string[]
}

// ─────────────────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The full run report written as Markdown and JSON. Produced in `main.ts`.
 * `schemaVersion` is bumped when breaking changes are made to this shape.
 */
export interface Report {
  schemaVersion: '1'
  runAt: string
  pr: {
    number: number
    sha: string
    changedFiles: string[]
  }
  inputs: ArtifactInventory
  changedAreas: ChangedArea[]
  findings: Finding[]
  gateStatus: GateStatus
  gateConfidence: GateConfidence
  gateReason: string
  policyRulesApplied: string[]
  crewEnabled: boolean
  deterministicOnly: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-specialist AI configuration. Overrides the crew-level provider, model,
 * and API key. `instructions` are user-supplied text appended to the specialist
 * prompt as a separate user turn; they are validated and sanitised by
 * `validateInstructions` in `crew/security.ts` before use.
 */
export interface SpecialistConfig {
  enabled: boolean
  provider?: LLMProvider
  model?: string
  apiKey?: string
  instructions?: string
}

/**
 * Root configuration object. Loaded by `loadConfig` in `config.ts` by merging
 * the user's YAML file over built-in defaults. Arrays replace defaults entirely
 * rather than extending them.
 *
 * See `.github/examples/config-reference.yml` for a fully annotated example.
 */
export interface Config {
  version: 1
  mode: BlockingMode
  inputs: {
    testResults: {
      /** Glob patterns relative to the workspace root for JUnit XML files. */
      junit?: string[]
      /** Glob patterns for Cobertura XML files (post-MVP). */
      cobertura?: string[]
    }
    coverage: {
      /** Glob patterns for LCOV `.info` files. */
      lcov?: string[]
      /** Glob patterns for Cobertura XML files (post-MVP). */
      cobertura?: string[]
      /** Glob patterns for JaCoCo XML files (post-MVP). */
      jacoco?: string[]
    }
    /** Glob patterns for requirements or spec documents (post-MVP). */
    requirements: string[]
    /** Glob patterns that identify test files. Used to classify `ChangedArea.fileType`. */
    testFiles: string[]
  }
  risk: {
    /** Files matching these globs are flagged as critical path; evidence bar is raised. */
    criticalPaths: string[]
    /** Files matching these globs are ignored (classified as `docs`). */
    ignorePaths: string[]
  }
  rules: {
    failOnTestFailure: boolean
    failOnMissingTestResults: boolean
    failOnMissingCoverage: boolean
    requireTestEvidenceForProductionChanges: boolean
    warnOnWeakAssertions: boolean
    warnOnPoorTestability: boolean
    /** Minimum % of changed lines that must be covered; null to disable. */
    minimumChangedLineCoverage: number | null
    missingCoverageWithThreshold: MissingCoveragePolicy
  }
  crew: {
    enabled: boolean
    provider: LLMProvider
    defaultModel: string
    changeAndRiskMapper: SpecialistConfig
    testEvidenceAnalyst: SpecialistConfig
    codeAndTestQualityReviewer: SpecialistConfig
  }
  output: {
    /** Relative path for the Markdown report. */
    markdown: string
    /** Relative path for the JSON report. */
    json: string
    prComment: boolean
    prCommentUpdateExisting: boolean
  }
}
