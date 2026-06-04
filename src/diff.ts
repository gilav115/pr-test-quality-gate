import * as core from '@actions/core'
import * as github from '@actions/github'
import { ChangedArea, LineRange } from './types'
import { minimatch } from 'minimatch'

export interface PullRequestDiff {
  number: number
  headSha: string
  changedFiles: ParsedFile[]
}

export interface ParsedFile {
  filename: string
  status: 'added' | 'modified' | 'removed' | 'renamed'
  changedRanges: LineRange[]
  patch?: string
}

/**
 * Fetches the list of changed files and their diff patches for the current PR
 * via the GitHub REST API, then parses each patch into structured line ranges.
 *
 * Requires a `pull_request` event context — throws if called on any other event.
 * Paginates through all changed files automatically.
 */
export async function fetchPRDiff(token: string): Promise<PullRequestDiff> {
  const octokit = github.getOctokit(token)
  const ctx = github.context

  if (!ctx.payload.pull_request) {
    throw new Error('This action must run on a pull_request event')
  }

  const prNumber = ctx.payload.pull_request.number
  const headSha = ctx.payload.pull_request.head.sha

  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner: ctx.repo.owner,
    repo: ctx.repo.repo,
    pull_number: prNumber,
    per_page: 100,
  })

  core.info(`Fetched ${files.length} changed file(s) across all pages`)

  return {
    number: prNumber,
    headSha,
    changedFiles: files.map((f) => ({
      filename: f.filename,
      status: f.status as ParsedFile['status'],
      changedRanges: parsePatchRanges(f.patch),
      patch: f.patch,
    })),
  }
}

/**
 * Parses a unified diff patch string into the list of added/modified line ranges
 * in the new file (the `+` side of each hunk header).
 */
function parsePatchRanges(patch?: string): LineRange[] {
  if (!patch) return []

  const ranges: LineRange[] = []
  const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm
  let match: RegExpExecArray | null

  while ((match = hunkHeader.exec(patch)) !== null) {
    const start = parseInt(match[1], 10)
    const length = match[2] !== undefined ? parseInt(match[2], 10) : 1
    if (length > 0) {
      ranges.push({ start, end: start + length - 1 })
    }
  }

  return ranges
}

/**
 * Classifies a file into one of four categories based on its path.
 *
 * Evaluation order:
 * 1. `ignorePaths` patterns → `'docs'` (treated as low-signal noise)
 * 2. `testFilePatterns` → `'test'`
 * 3. Known config extensions (yml, json, toml, etc.) → `'config'`
 * 4. Known doc extensions (md, txt, rst, adoc) → `'docs'`
 * 5. Everything else → `'production'`
 */
export function classifyFile(
  filename: string,
  testFilePatterns: string[],
  ignorePatterns: string[]
): ChangedArea['fileType'] {
  if (ignorePatterns.some((p) => minimatch(filename, p, { dot: true }))) {
    return 'docs'
  }
  if (testFilePatterns.some((p) => minimatch(filename, p, { dot: true }))) {
    return 'test'
  }
  if (filename.match(/\.(yml|yaml|json|toml|ini|env)$/)) {
    return 'config'
  }
  if (filename.match(/\.(md|txt|rst|adoc)$/)) {
    return 'docs'
  }
  // Dotfiles with no code extension (.gitignore, .eslintignore, .editorconfig, etc.)
  const basename = filename.split('/').pop() ?? filename
  if (basename.startsWith('.') && !basename.match(/\.(ts|tsx|js|jsx|py|go|rb|java|rs|c|cpp|h|cs|vue|svelte)$/)) {
    return 'config'
  }
  return 'production'
}
