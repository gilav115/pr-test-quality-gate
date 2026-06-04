/**
 * Tests for src/artefacts/lcov.ts — LCOV coverage file parser.
 *
 * Each test writes a small LCOV-format string to a temp file and passes the
 * path to parseLCOV(). Temp files are cleaned up in afterEach.
 * No mocks — the real filesystem and parser run on real temp files.
 *
 * Helper:
 *   writeTmp(content) — writes content to a randomly-named .info temp file
 *   and registers it for cleanup. Returns the absolute file path.
 *
 * parseLCOV() coverage:
 *   * DA: lines with hit count > 0 are in the covered set; count 0 excluded
 *   * Absolute SF: paths are normalised to workspace-relative paths
 *   * Multiple SF: records in one file produce separate map entries
 *   * Empty file returns empty map
 *
 * mergeCoverageMaps() coverage:
 *   * A line covered in any input map is covered in the merged output
 *   * Files present in only one map appear in the merged output
 *   * No inputs returns empty map
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { parseLCOV, mergeCoverageMaps } from '../lcov'

let tmpFiles: string[] = []
let tmpDirs: string[] = []

function writeTmp(content: string): string {
  const file = path.join(os.tmpdir(), `lcov-${Math.random().toString(36).slice(2)}.info`)
  fs.writeFileSync(file, content, 'utf8')
  tmpFiles.push(file)
  return file
}

/** Creates a temporary workspace with a given file tree and returns [workspaceRoot, lcovPath]. */
function mkWorkspace(
  files: Record<string, string>,
  lcovContent: string,
  lcovRelPath: string,
): [string, string] {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'lcov-ws-'))
  tmpDirs.push(ws)
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(ws, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf8')
  }
  const lcovAbs = path.join(ws, lcovRelPath)
  fs.mkdirSync(path.dirname(lcovAbs), { recursive: true })
  fs.writeFileSync(lcovAbs, lcovContent, 'utf8')
  return [ws, lcovAbs]
}

afterEach(() => {
  for (const f of tmpFiles) {
    try { fs.unlinkSync(f) } catch { /* already gone */ }
  }
  tmpFiles = []
  for (const d of tmpDirs) {
    try { fs.rmSync(d, { recursive: true }) } catch { /* already gone */ }
  }
  tmpDirs = []
})

const WORKSPACE = '/workspace'

describe('parseLCOV', () => {
  it('parses covered lines for a single file', () => {
    const lcov = [
      'SF:src/foo.ts',
      'DA:1,1',
      'DA:2,0', // not covered
      'DA:3,5',
      'end_of_record',
    ].join('\n')

    const map = parseLCOV(writeTmp(lcov), WORKSPACE)
    expect(map['src/foo.ts'].has(1)).toBe(true)
    expect(map['src/foo.ts'].has(2)).toBe(false) // 0 hits
    expect(map['src/foo.ts'].has(3)).toBe(true)
  })

  it('normalises absolute paths to workspace-relative paths', () => {
    const lcov = [
      `SF:${WORKSPACE}/src/bar.ts`,
      'DA:10,1',
      'end_of_record',
    ].join('\n')

    const map = parseLCOV(writeTmp(lcov), WORKSPACE)
    expect(Object.keys(map)).toContain('src/bar.ts')
  })

  it('parses multiple files in one LCOV file', () => {
    const lcov = [
      'SF:src/a.ts',
      'DA:1,1',
      'end_of_record',
      'SF:src/b.ts',
      'DA:5,2',
      'end_of_record',
    ].join('\n')

    const map = parseLCOV(writeTmp(lcov), WORKSPACE)
    expect(Object.keys(map)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(map['src/a.ts'].has(1)).toBe(true)
    expect(map['src/b.ts'].has(5)).toBe(true)
  })

  it('returns an empty map for an empty file', () => {
    const map = parseLCOV(writeTmp(''), WORKSPACE)
    expect(Object.keys(map)).toHaveLength(0)
  })

  it('root-relative SF: path is not confused with LCOV-subdir path (regression)', () => {
    // Regression: LCOV at coverage/lcov.info with SF:src/foo.py emitting
    // workspace-root-relative paths. The previous code would pick
    // coverage/src/foo.py (inside workspace, no '..' prefix) even though
    // that path does not exist. The correct result is src/foo.py.
    const lcovContent = [
      'SF:src/foo.py',
      'DA:1,1',
      'end_of_record',
    ].join('\n')
    // Source file exists at <ws>/src/foo.py — NOT at <ws>/coverage/src/foo.py
    const [ws, lcovPath] = mkWorkspace({ 'src/foo.py': '' }, lcovContent, 'coverage/lcov.info')
    const map = parseLCOV(lcovPath, ws)
    expect(Object.keys(map)).toContain('src/foo.py')
    expect(Object.keys(map)).not.toContain('coverage/src/foo.py')
  })

  it('monorepo sub-package: SF: path relative to package root resolves correctly', () => {
    // LCOV at packages/auth/coverage/lcov.info with SF:src/auth.ts
    // (package-relative). The source file is at packages/auth/src/auth.ts.
    const lcovContent = [
      'SF:src/auth.ts',
      'DA:5,2',
      'end_of_record',
    ].join('\n')
    const [ws, lcovPath] = mkWorkspace(
      { 'packages/auth/src/auth.ts': '' },
      lcovContent,
      'packages/auth/coverage/lcov.info',
    )
    const map = parseLCOV(lcovPath, ws)
    expect(Object.keys(map)).toContain('packages/auth/src/auth.ts')
  })
})

describe('mergeCoverageMaps', () => {
  it('merges two maps — a line covered in either is covered in the merge', () => {
    const a = { 'src/foo.ts': new Set([1, 2]) }
    const b = { 'src/foo.ts': new Set([2, 3]) }

    const merged = mergeCoverageMaps(a, b)
    expect([...merged['src/foo.ts']].sort()).toEqual([1, 2, 3])
  })

  it('includes files present in only one map', () => {
    const a = { 'src/foo.ts': new Set([1]) }
    const b = { 'src/bar.ts': new Set([5]) }

    const merged = mergeCoverageMaps(a, b)
    expect(Object.keys(merged)).toContain('src/foo.ts')
    expect(Object.keys(merged)).toContain('src/bar.ts')
  })

  it('returns an empty map when no inputs are provided', () => {
    const merged = mergeCoverageMaps()
    expect(Object.keys(merged)).toHaveLength(0)
  })
})
