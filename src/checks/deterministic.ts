import * as fs from 'fs'
import * as path from 'path'
import { minimatch } from 'minimatch'
import { Config, ChangedArea, DeterministicChecks, ArtifactInventory, ArtifactDetail, TestResult, CoverageMap, AreaEvidenceScore, EvidenceBasis } from '../types'
import { PullRequestDiff, classifyFile } from '../diff'
import { parseJUnitXML } from '../artefacts/junit'
import { parseLCOV, mergeCoverageMaps } from '../artefacts/lcov'

export async function runDeterministicChecks(
  diff: PullRequestDiff,
  config: Config,
  workspaceRoot: string
): Promise<DeterministicChecks> {
  const artifacts = detectArtifacts(config, workspaceRoot)
  const testResults = await collectTestResults(artifacts, workspaceRoot)
  const coverageMap = await collectCoverage(artifacts, workspaceRoot)

  const changedAreas: ChangedArea[] = diff.changedFiles
    .filter((f) => f.status !== 'removed')
    .map((f) => {
      const fileType = classifyFile(f.filename, config.inputs.testFiles, config.risk.ignorePaths)
      const isCriticalPath = config.risk.criticalPaths.some((p) =>
        minimatch(f.filename, p, { dot: true })
      )
      const covered = coverageMap[f.filename] ?? null

      const coveredLines = covered
        ? f.changedRanges.flatMap((r) => {
            const lines = []
            for (let l = r.start; l <= r.end; l++) {
              if (covered.has(l)) lines.push(l)
            }
            return lines
          })
        : null

      // Actual changed line count (sum of hunk lengths) — not a bounding range
      const changedLineCount = f.changedRanges.reduce((sum, r) => sum + (r.end - r.start + 1), 0)
      const mergedRange = mergeRanges(f.changedRanges)

      return {
        file: f.filename,
        lineRange: mergedRange,
        changedLineCount,
        riskTags: [],
        isCriticalPath,
        fileType,
        hasTestEvidence: false,
        coveredLines,
        // placeholder — overwritten below after hasTestEvidence is set
        evidenceScore: { score: 0, basis: 'none' as EvidenceBasis, facts: [], assumptions: [], gaps: [], hasCoverageGap: false, hasRelatedTestsInResults: false },
      }
    })

  // Mark production files that have a related test file in the same PR
  const changedTestFiles = changedAreas
    .filter((a) => a.fileType === 'test')
    .map((a) => a.file)

  for (const area of changedAreas) {
    if (area.fileType === 'production') {
      area.hasTestEvidence = hasNearbyTestEvidence(area.file, changedTestFiles)
    }
  }

  // Score each area now that hasTestEvidence and coveredLines are final
  for (const area of changedAreas) {
    area.evidenceScore = scoreAreaEvidence(area, artifacts, testResults)
  }

  const productionChangesWithoutTests = changedAreas
    .filter((a) => a.fileType === 'production' && !a.hasTestEvidence)
    .map((a) => a.file)

  const criticalPathsChanged = changedAreas
    .filter((a) => a.isCriticalPath && a.fileType === 'production')
    .map((a) => a.file)

  const failingTests = testResults.filter((t) => t.status === 'failed')
  const skippedTests = testResults.filter((t) => t.status === 'skipped')

  return {
    changedAreas,
    artifacts,
    testResults,
    coverageMap,
    productionChangesWithoutTests,
    criticalPathsChanged,
    failingTests,
    skippedTests,
  }
}

function detectArtifacts(config: Config, root: string): ArtifactInventory {
  const junitPatterns = config.inputs.testResults.junit ?? []
  const coveragePatterns = [
    ...(config.inputs.coverage.lcov ?? []),
    ...(config.inputs.coverage.cobertura ?? []),
    ...(config.inputs.coverage.jacoco ?? []),
  ]
  const requirementsPatterns = config.inputs.requirements

  const junitFiles = resolveGlobs(junitPatterns, root)
  const coverageFiles = resolveGlobs(coveragePatterns, root)
  const requirementFiles = resolveGlobs(requirementsPatterns, root)

  const detail = (configured: boolean, files: string[]): ArtifactDetail => ({
    status: !configured ? 'not_configured' : files.length === 0 ? 'not_found' : 'found',
    files,
    parseErrors: [],
  })

  return {
    testResults: detail(junitPatterns.length > 0, junitFiles),
    coverage: detail(coveragePatterns.length > 0, coverageFiles),
    requirements: detail(requirementsPatterns.length > 0, requirementFiles),
  }
}

/**
 * Expands glob patterns relative to `root` using minimatch.
 * Uses a synchronous recursive walk — fs.glob is not available in Node 20.
 */
function resolveGlobs(patterns: string[], root: string): string[] {
  const results: string[] = []
  for (const pattern of patterns) {
    try {
      results.push(...walkAndMatch(pattern, root))
    } catch {
      // non-fatal: bad pattern or unreadable directory
    }
  }
  return [...new Set(results)]
}

const WALK_MAX_DEPTH = 20
const SKIP_DIRS = new Set(['node_modules', '.git'])

function walkAndMatch(pattern: string, dir: string, root?: string, depth = 0): string[] {
  if (depth > WALK_MAX_DEPTH) return []
  const resolvedRoot = root ?? dir
  const results: string[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return results
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const fullPath = path.join(dir, entry.name)
    const relPath = path.relative(resolvedRoot, fullPath)
    if (entry.isDirectory()) {
      results.push(...walkAndMatch(pattern, fullPath, resolvedRoot, depth + 1))
    } else if (minimatch(relPath, pattern, { dot: true })) {
      results.push(fullPath)
    }
  }
  return results
}

async function collectTestResults(inventory: ArtifactInventory, workspaceRoot: string): Promise<TestResult[]> {
  const results: TestResult[] = []
  for (const f of inventory.testResults.files) {
    try {
      results.push(...(await parseJUnitXML(f)))
    } catch (err) {
      inventory.testResults.parseErrors.push(
        `${f}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }
  if (inventory.testResults.status === 'found') {
    const allFailed = inventory.testResults.parseErrors.length === inventory.testResults.files.length
    inventory.testResults.status = allFailed ? 'parse_error' : results.length === 0 ? 'empty' : 'found'
  }
  // jest-junit and some other tools emit absolute file paths in the `file` attribute.
  // Normalise to workspace-relative here so downstream matching always works on
  // consistent relative paths regardless of where the runner was invoked.
  return results.map((r) => ({
    ...r,
    file: r.file && path.isAbsolute(r.file) ? path.relative(workspaceRoot, r.file) : r.file,
  }))
}

async function collectCoverage(inventory: ArtifactInventory, workspaceRoot: string): Promise<CoverageMap> {
  const maps: CoverageMap[] = []
  for (const f of inventory.coverage.files) {
    try {
      maps.push(parseLCOV(f, workspaceRoot))
    } catch (err) {
      inventory.coverage.parseErrors.push(
        `${f}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }
  if (inventory.coverage.status === 'found') {
    const allFailed = inventory.coverage.parseErrors.length === inventory.coverage.files.length
    inventory.coverage.status = allFailed ? 'parse_error' : maps.length === 0 ? 'empty' : 'found'
  }
  return mergeCoverageMaps(...maps)
}

/**
 * Scores the evidence available for a single changed area.
 *
 * Non-production files score 100 immediately — they require no test evidence.
 * For production files, we accumulate a 0–100 score from verifiable signals:
 *   +20  related test file changed in this PR
 *   +30  related tests passing in supplied results (matched by file/classname)
 *   +8   tests passing in suite but no name match (weak assumption only)
 *   -35  related tests failing
 *   +30  ≥80% changed lines covered
 *   +12  50–79% covered
 *   -12  <50% covered
 *   -25  0% covered
 *   -15  critical path AND score < 50 (tightens the bar)
 *
 * hasCoverageGap is set when coverage data is present and coverage is < 50%.
 * Gaps list what would be needed to score higher but was not supplied.
 */
export function scoreAreaEvidence(
  area: ChangedArea,
  artifacts: ArtifactInventory,
  testResults: TestResult[],
): AreaEvidenceScore {
  if (area.fileType !== 'production') {
    return { score: 0, basis: 'none', facts: [], assumptions: [], gaps: [], hasCoverageGap: false, hasRelatedTestsInResults: false }
  }

  const facts: string[] = []
  const assumptions: string[] = []
  const gaps: string[] = []
  let score = 0
  let hasCoverageGap = false
  let hasRelatedTestsInResults = false

  const fileName = stripTestSuffix(path.basename(area.file, path.extname(area.file)))

  // ── Test file changed in this PR ──────────────────────────────────────────
  if (area.hasTestEvidence) {
    score += 20
    facts.push('related test file changed in this PR')
  }

  // ── Test execution results ─────────────────────────────────────────────────
  if (artifacts.testResults.status === 'found') {
    const prodDir = path.dirname(area.file)
    const matchesFile = (t: TestResult) => {
      if (t.file && t.file.includes('/')) {
        // Path-bearing file attribute (already normalised to workspace-relative).
        // Check base name first; then apply directory matching flexible enough
        // to handle mirrored test trees, __tests__ subdirs, and direct co-location.
        const testBase = stripTestSuffix(path.basename(t.file, path.extname(t.file)))
        if (testBase !== fileName) return false
        const testDir = path.dirname(t.file)
        // Exact same directory
        if (testDir === prodDir) return true
        // One level below (e.g. src/payments/__tests__)
        if (path.dirname(testDir) === prodDir) return true
        // Mirrored test tree: last directory segment matches
        // (tests/payments/foo.test.ts → src/payments/foo.ts)
        // This prevents cross-matching: src/a/utils.ts vs src/b/utils.test.ts
        const lastProdSeg = path.basename(prodDir)
        if (lastProdSeg && path.basename(testDir) === lastProdSeg) return true
        // Top-level production files (prodDir is a single path segment like 'src')
        // accept tests in any root-level test directory (test/, tests/, spec/, etc.)
        if (!prodDir.includes('/') && !prodDir.includes(path.sep)) return true
        return false
      }
      // No reliable path (classname only or no directory): fall back to basename
      const byFile = t.file
        ? stripTestSuffix(path.basename(t.file, path.extname(t.file))) === fileName
        : false
      const byClass = stripTestSuffix(path.basename(t.classname, path.extname(t.classname))) === fileName
      return byFile || byClass
    }

    const related = testResults.filter(matchesFile)
    const relatedPassing = related.filter((t) => t.status === 'passed')
    const relatedFailing = related.filter((t) => t.status === 'failed')

    if (relatedFailing.length > 0) {
      score -= 35
      facts.push(`${relatedFailing.length} related test(s) failing`)
    }
    if (relatedPassing.length > 0) {
      score += 30
      hasRelatedTestsInResults = true
      facts.push(`${relatedPassing.length} related test(s) passing`)
    } else if (related.length === 0) {
      const totalPassing = testResults.filter((t) => t.status === 'passed').length
      if (totalPassing > 0) {
        score += 8
        assumptions.push(`${totalPassing} tests passing in suite — no name match to this file`)
      } else {
        gaps.push('no related tests found in results by name')
      }
    }
  } else {
    gaps.push(
      artifacts.testResults.status === 'not_configured'
        ? 'test execution results not configured'
        : `test execution results: ${artifacts.testResults.status}`,
    )
  }

  // ── Line coverage ─────────────────────────────────────────────────────────
  if (artifacts.coverage.status === 'found') {
    if (area.coveredLines === null) {
      gaps.push('file not present in coverage report')
    } else if (area.changedLineCount > 0) {
      const covered = area.coveredLines.length
      const total = area.changedLineCount
      const pct = Math.round((covered / total) * 100)
      if (pct >= 80) {
        score += 30
        facts.push(`${pct}% of changed lines covered (${covered}/${total})`)
      } else if (pct >= 50) {
        score += 12
        facts.push(`${pct}% of changed lines covered (${covered}/${total})`)
      } else if (pct > 0) {
        score -= 12
        hasCoverageGap = true
        facts.push(`${pct}% of changed lines covered — ${total - covered} changed line(s) uncovered`)
      } else {
        score -= 25
        hasCoverageGap = true
        facts.push(`0% coverage — all ${total} changed line(s) uncovered`)
      }
    }
  } else {
    gaps.push(
      artifacts.coverage.status === 'not_configured'
        ? 'coverage not configured'
        : `coverage: ${artifacts.coverage.status}`,
    )
  }

  // ── Critical path modifier ────────────────────────────────────────────────
  if (area.isCriticalPath && score < 50) {
    score = Math.max(0, score - 15)
    facts.push('critical path — evidence bar raised')
  }

  const s = Math.max(0, Math.min(100, score))
  const hasTestExecution = artifacts.testResults.status === 'found'
  const hasCoverageData = artifacts.coverage.status === 'found'

  let basis: EvidenceBasis
  if (s >= 70 && hasTestExecution && hasCoverageData) {
    basis = 'proven'
  } else if (s >= 55) {
    basis = 'strong'
  } else if (s >= 35) {
    basis = 'moderate'
  } else if (s >= 15) {
    basis = 'weak'
  } else {
    basis = 'none'
  }

  return { score: s, basis, facts, assumptions, gaps, hasCoverageGap, hasRelatedTestsInResults }
}

/**
 * Returns true if any changed test file corresponds to the production file by name.
 * Strips test/spec suffixes before comparing so `foo.test.ts`, `foo.spec.ts`,
 * `foo_test.go`, and `FooTest.java` all match `foo`.
 * Uses exact base-name equality, not substring matching, to avoid false positives
 * (e.g. `user.ts` must not match `power-user.test.ts`).
 */
/**
 * Returns true if any changed test file has a name that corresponds to the
 * production file by base name (after stripping test/spec suffixes).
 *
 * No directory constraint is applied: mirrored test trees (`src/foo.ts` ↔
 * `test/foo.test.ts`) and deeply nested mirrors (`tests/unit/foo.test.ts`)
 * both register as evidence. This matches the common convention that a test
 * file's name — not its location — is what ties it to a source file.
 */
export function hasNearbyTestEvidence(productionFile: string, changedTestFiles: string[]): boolean {
  const prodBase = path.basename(productionFile, path.extname(productionFile)).toLowerCase()
  return changedTestFiles.some(
    (tf) => stripTestSuffix(path.basename(tf, path.extname(tf))) === prodBase
  )
}

/**
 * Strips test/spec suffixes before lowercasing so that case-sensitive patterns
 * (`Test$` for Java) can be applied without false-positives from bare `test$`
 * which would corrupt names like `protest` or `context`.
 *
 * Handled patterns (in order):
 *   foo.test, foo.spec   — dot-separated (JS/TS/Python)
 *   foo_test             — underscore-separated (Go, Python)
 *   FooTest              — PascalCase suffix (Java) — capital T only
 */
function stripTestSuffix(name: string): string {
  return name
    .replace(/\.(test|spec)$/i, '')
    .replace(/_test$/i, '')
    .replace(/Test$/, '')
    .toLowerCase()
}

/** Collapses multiple changed hunks into a single bounding line range. */
function mergeRanges(ranges: { start: number; end: number }[]): { start: number; end: number } {
  if (ranges.length === 0) return { start: 0, end: 0 }
  const start = Math.min(...ranges.map((r) => r.start))
  const end = Math.max(...ranges.map((r) => r.end))
  return { start, end }
}
