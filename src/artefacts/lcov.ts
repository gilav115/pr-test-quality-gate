import * as fs from 'fs'
import * as path from 'path'
import { CoverageMap } from '../types'

const MAX_LCOV_FILE_BYTES = 50 * 1024 * 1024 // 50 MB

/**
 * Parses an LCOV coverage file into a map of workspace-relative file paths
 * to the set of line numbers that were executed at least once.
 *
 * LCOV is produced by Istanbul/nyc (JavaScript), lcov (C/C++),
 * and pytest-cov (`--cov-report=lcov`).
 *
 * SF: paths are resolved using disk-existence checks across three candidate
 * locations (LCOV parent dir, LCOV dir, workspace root). See resolveSFPath.
 */
export function parseLCOV(filePath: string, workspaceRoot: string): CoverageMap {
  const stat = fs.statSync(filePath)
  if (stat.size > MAX_LCOV_FILE_BYTES) {
    throw new Error(
      `LCOV file exceeds size limit (${Math.round(stat.size / 1024 / 1024)} MB > 50 MB): ${filePath}`
    )
  }

  const content = fs.readFileSync(filePath, 'utf8')
  const coverageMap: CoverageMap = {}
  const lcovDir = path.dirname(filePath)

  let currentFile: string | null = null

  for (const line of content.split('\n')) {
    const trimmed = line.trim()

    if (trimmed.startsWith('SF:')) {
      const rawPath = trimmed.slice(3)
      currentFile = resolveSFPath(rawPath, lcovDir, workspaceRoot)
      if (!coverageMap[currentFile]) {
        coverageMap[currentFile] = new Set()
      }
    } else if (trimmed.startsWith('DA:') && currentFile) {
      const [lineNoStr, hitsStr] = trimmed.slice(3).split(',')
      const lineNo = parseInt(lineNoStr, 10)
      const hits = parseInt(hitsStr, 10)
      if (!isNaN(lineNo) && hits > 0) {
        coverageMap[currentFile].add(lineNo)
      }
    } else if (trimmed === 'end_of_record') {
      currentFile = null
    }
  }

  return coverageMap
}

/**
 * Resolves an SF: source path from an LCOV file to a workspace-relative path.
 *
 * Tools emit SF: paths in one of three styles:
 *   1. Absolute (/workspace/src/foo.ts) — normalised directly.
 *   2. Relative to the package root (src/foo.ts in a monorepo sub-package).
 *   3. Relative to the workspace root (most common: pytest-cov, Istanbul, etc.).
 *
 * We generate three candidates and pick the first one whose resolved path
 * actually exists on disk. This avoids the previous bug where a path like
 * "src/foo.py" inside an LCOV file at "coverage/lcov.info" would resolve to
 * "coverage/src/foo.py" (inside the workspace, no ".." prefix) without ever
 * checking whether that path is real. If no candidate exists, we fall back
 * to the workspace-root resolution, which is correct for the common case.
 */
function resolveSFPath(rawPath: string, lcovDir: string, workspaceRoot: string): string {
  if (path.isAbsolute(rawPath)) {
    return path.relative(workspaceRoot, rawPath)
  }

  const candidates = [
    // Candidate A: relative to the LCOV file's parent directory.
    // Handles monorepos where LCOV lives in coverage/ and source is in src/ of the same package.
    path.relative(workspaceRoot, path.resolve(path.dirname(lcovDir), rawPath)),
    // Candidate B: relative to the LCOV file's own directory (less common, e.g. LCOV at package root).
    path.relative(workspaceRoot, path.resolve(lcovDir, rawPath)),
    // Candidate C: relative to workspace root — the most common tool convention.
    path.relative(workspaceRoot, path.resolve(workspaceRoot, rawPath)),
  ]

  const found = candidates.find(
    (c) => !c.startsWith('..') && fs.existsSync(path.join(workspaceRoot, c))
  )
  return found ?? candidates[candidates.length - 1]
}

/**
 * Merges multiple coverage maps into one.
 * A line is considered covered if it is covered in any of the input maps.
 * Used when multiple coverage files are provided (e.g. monorepo packages).
 */
export function mergeCoverageMaps(...maps: CoverageMap[]): CoverageMap {
  const merged: CoverageMap = {}
  for (const map of maps) {
    for (const [file, lines] of Object.entries(map)) {
      if (!merged[file]) {
        merged[file] = new Set()
      }
      for (const line of lines) {
        merged[file].add(line)
      }
    }
  }
  return merged
}
