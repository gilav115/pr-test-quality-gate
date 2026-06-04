import * as fs from 'fs'
import * as path from 'path'
import { Config, CrewOutput, DeterministicChecks } from '../types'
import { PullRequestDiff } from '../diff'
import { createClientFromConfig } from './llm'
import { runChangeMapper } from './changeMapper'
import { runEvidenceAnalyst } from './evidenceAnalyst'
import { runQualityReviewer } from './qualityReviewer'
import { scrubSecrets } from './security'

/** Maximum lines read from any single source file for LLM context. */
const MAX_SNIPPET_LINES = 300

/**
 * Runs the three-specialist AI crew in sequence:
 *   1. Change and Risk Mapper — tags each file with risk categories
 *   2. Test Evidence Analyst — evaluates evidence quality against risk
 *   3. Code and Test Quality Reviewer — flags trust-reducing test issues
 *
 * Results from step 1 (the risk map) are applied back onto `checks.changedAreas`
 * so deterministic scores already incorporate risk context in the final report.
 *
 * On API key or network failure the action logs a warning and returns empty crew
 * output — the deterministic gate result is never blocked by crew failures.
 */
export async function runCrew(
  diff: PullRequestDiff,
  checks: DeterministicChecks,
  config: Config,
  workspaceRoot: string,
): Promise<CrewOutput> {
  const changedAreas = checks.changedAreas
  const changedFiles = changedAreas.map((a) => a.file)
  const knownFileSet = new Set(changedFiles)

  // Build patch lookup: file → raw diff patch (scrubbed)
  const patches: Record<string, string> = {}
  for (const f of diff.changedFiles) {
    if (f.patch) patches[f.filename] = f.patch
  }

  // ── Specialist 1: Change and Risk Mapper ────────────────────────────────
  const mapperConfig = config.crew.changeAndRiskMapper
  const { client: mapperClient, model: mapperModel } = createClientFromConfig(config, mapperConfig)

  const changeMapper = await runChangeMapper(
    mapperClient,
    mapperModel,
    changedAreas,
    patches,
    mapperConfig.instructions,
  )

  // Apply risk tags back onto changedAreas so the report reflects them
  for (const area of changedAreas) {
    const tags = changeMapper.riskMap[area.file]
    if (tags) area.riskTags = tags
  }

  // ── Specialist 2: Test Evidence Analyst ─────────────────────────────────
  const analystConfig = config.crew.testEvidenceAnalyst
  const { client: analystClient, model: analystModel } = createClientFromConfig(config, analystConfig)

  const testFileSnippets = readSnippets(
    changedAreas.filter((a) => a.fileType === 'test').map((a) => a.file),
    workspaceRoot,
    knownFileSet,
  )

  const evidenceAnalyst = await runEvidenceAnalyst(
    analystClient,
    analystModel,
    changedFiles,
    changeMapper.riskMap,
    checks.testResults,
    checks.artifacts,
    testFileSnippets,
    analystConfig.instructions,
  )

  // ── Specialist 3: Code and Test Quality Reviewer ─────────────────────────
  const reviewerConfig = config.crew.codeAndTestQualityReviewer
  const { client: reviewerClient, model: reviewerModel } = createClientFromConfig(config, reviewerConfig)

  // Send changed production files + their test counterparts
  const codeFiles = [
    ...changedAreas.filter((a) => a.fileType === 'production').map((a) => a.file),
    ...changedAreas.filter((a) => a.fileType === 'test').map((a) => a.file),
  ]
  const codeSnippets = readSnippets(codeFiles, workspaceRoot, knownFileSet)

  const qualityReviewer = await runQualityReviewer(
    reviewerClient,
    reviewerModel,
    changedFiles,
    changeMapper.riskMap,
    codeSnippets,
    reviewerConfig.instructions,
  )

  return { changeMapper, evidenceAnalyst, qualityReviewer }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Reads source files and returns a map of file path → content (scrubbed).
 * Files that cannot be read are omitted without error.
 * Content is capped at `MAX_SNIPPET_LINES` to keep prompts manageable.
 */
function readSnippets(
  files: string[],
  workspaceRoot: string,
  knownFileSet: Set<string>,
): Record<string, string> {
  const snippets: Record<string, string> = {}

  for (const file of files) {
    if (!knownFileSet.has(file)) continue
    const absolute = path.isAbsolute(file) ? file : path.join(workspaceRoot, file)
    try {
      const content = fs.readFileSync(absolute, 'utf8')
      const lines = content.split('\n')
      const truncated =
        lines.length > MAX_SNIPPET_LINES
          ? lines.slice(0, MAX_SNIPPET_LINES).join('\n') +
            `\n[... ${lines.length - MAX_SNIPPET_LINES} lines truncated ...]`
          : content
      snippets[file] = scrubSecrets(truncated)
    } catch {
      // Non-fatal — file may have been deleted or be unreadable
    }
  }

  return snippets
}
