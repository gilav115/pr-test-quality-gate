/**
 * Tests for src/crew/responseParser.ts — the LLM response validation layer.
 *
 * parseFindings() and parseRiskMap() are the boundary between raw LLM output
 * and typed internal objects. Both are pure: given the same raw string and
 * knownFiles set they always return the same result. No mocks needed.
 *
 * parseFindings coverage:
 *   * Valid finding is parsed with correct fields and lineRange
 *   * Findings referencing unknown files are dropped
 *   * Findings with missing required fields (id, type, severity, summary, evidence.file) are dropped
 *   * Invalid JSON returns empty array
 *   * Missing `findings` key returns empty array
 *
 * parseRiskMap coverage:
 *   * Valid risk map is parsed with correct tags
 *   * High-risk tags receive isHighRisk: true; others receive isHighRisk: false
 *   * Entries for unknown files are dropped
 *   * Unknown tag strings are silently discarded
 *   * Files with only invalid tags are excluded from the result
 *   * Invalid JSON returns empty map
 */
import { parseFindings, parseRiskMap } from '../responseParser'

const KNOWN_FILES = new Set(['src/auth.ts', 'src/payments.ts'])

// ---------------------------------------------------------------------------
// parseFindings
// ---------------------------------------------------------------------------

describe('parseFindings', () => {
  it('parses a valid finding including lineRange', () => {
    const raw = JSON.stringify({
      findings: [{
        id: 'cm-1',
        type: 'evidence-based-risk',
        severity: 'warning',
        summary: 'Missing error handling on auth path',
        evidence: { file: 'src/auth.ts', lineRange: { start: 10, end: 20 } },
      }],
    })

    const result = parseFindings(raw, KNOWN_FILES)
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('cm-1')
    expect(result[0].type).toBe('evidence-based-risk')
    expect(result[0].evidence.file).toBe('src/auth.ts')
    expect(result[0].evidence.lineRange).toEqual({ start: 10, end: 20 })
  })

  it('drops findings referencing unknown files', () => {
    const raw = JSON.stringify({
      findings: [{
        id: 'cm-2',
        type: 'evidence-based-risk',
        severity: 'warning',
        summary: 'Something',
        evidence: { file: 'src/unknown.ts' },
      }],
    })

    expect(parseFindings(raw, KNOWN_FILES)).toHaveLength(0)
  })

  it('drops findings with missing id', () => {
    const raw = JSON.stringify({
      findings: [{
        type: 'evidence-based-risk',
        severity: 'warning',
        summary: 'x',
        evidence: { file: 'src/auth.ts' },
      }],
    })

    expect(parseFindings(raw, KNOWN_FILES)).toHaveLength(0)
  })

  it('drops findings with an unknown type value', () => {
    const raw = JSON.stringify({
      findings: [{
        id: 'cm-3',
        type: 'made-up-type',
        severity: 'warning',
        summary: 'x',
        evidence: { file: 'src/auth.ts' },
      }],
    })

    expect(parseFindings(raw, KNOWN_FILES)).toHaveLength(0)
  })

  it('drops findings with missing evidence.file', () => {
    const raw = JSON.stringify({
      findings: [{
        id: 'cm-4',
        type: 'evidence-based-risk',
        severity: 'warning',
        summary: 'x',
        evidence: { lineRange: { start: 1, end: 5 } },
      }],
    })

    expect(parseFindings(raw, KNOWN_FILES)).toHaveLength(0)
  })

  it('returns empty array on invalid JSON', () => {
    expect(parseFindings('not json at all', KNOWN_FILES)).toHaveLength(0)
  })

  it('returns empty array when findings key is missing', () => {
    const raw = JSON.stringify({ riskMap: {} })
    expect(parseFindings(raw, KNOWN_FILES)).toHaveLength(0)
  })

  it('returns only valid findings when response is mixed valid and invalid', () => {
    const raw = JSON.stringify({
      findings: [
        {
          id: 'good-1',
          type: 'informational',
          severity: 'info',
          summary: 'Note',
          evidence: { file: 'src/auth.ts' },
        },
        {
          // missing id — invalid
          type: 'evidence-based-risk',
          severity: 'warning',
          summary: 'x',
          evidence: { file: 'src/auth.ts' },
        },
      ],
    })

    const result = parseFindings(raw, KNOWN_FILES)
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('good-1')
  })
})

// ---------------------------------------------------------------------------
// parseRiskMap
// ---------------------------------------------------------------------------

describe('parseRiskMap', () => {
  it('parses a valid risk map with multiple files and tags', () => {
    const raw = JSON.stringify({
      riskMap: {
        'src/auth.ts': ['authentication', 'authorization'],
        'src/payments.ts': ['persistence'],
      },
    })

    const result = parseRiskMap(raw, KNOWN_FILES)
    expect(result['src/auth.ts']).toHaveLength(2)
    expect(result['src/payments.ts']).toHaveLength(1)
    expect(result['src/payments.ts'][0].tag).toBe('persistence')
  })

  it('sets isHighRisk: true for high-risk tags and false for others', () => {
    const raw = JSON.stringify({
      riskMap: {
        'src/auth.ts': ['authentication', 'validation'],
      },
    })

    const result = parseRiskMap(raw, KNOWN_FILES)
    const authTag = result['src/auth.ts'].find((t) => t.tag === 'authentication')
    const validationTag = result['src/auth.ts'].find((t) => t.tag === 'validation')

    expect(authTag?.isHighRisk).toBe(true)
    expect(validationTag?.isHighRisk).toBe(false)
  })

  it('drops entries for files not in the known set', () => {
    const raw = JSON.stringify({
      riskMap: { 'src/nonexistent.ts': ['validation'] },
    })

    expect(Object.keys(parseRiskMap(raw, KNOWN_FILES))).toHaveLength(0)
  })

  it('silently discards unknown tag values', () => {
    const raw = JSON.stringify({
      riskMap: { 'src/auth.ts': ['authentication', 'totally-made-up'] },
    })

    const result = parseRiskMap(raw, KNOWN_FILES)
    expect(result['src/auth.ts']).toHaveLength(1)
    expect(result['src/auth.ts'][0].tag).toBe('authentication')
  })

  it('excludes files where all tags are invalid', () => {
    const raw = JSON.stringify({
      riskMap: { 'src/auth.ts': ['made-up-1', 'made-up-2'] },
    })

    expect(Object.keys(parseRiskMap(raw, KNOWN_FILES))).toHaveLength(0)
  })

  it('returns empty map on invalid JSON', () => {
    expect(parseRiskMap('not json', KNOWN_FILES)).toEqual({})
  })

  it('returns empty map when riskMap key is missing', () => {
    const raw = JSON.stringify({ findings: [] })
    expect(parseRiskMap(raw, KNOWN_FILES)).toEqual({})
  })

  it('correctly identifies all five high-risk tag types', () => {
    const raw = JSON.stringify({
      riskMap: {
        'src/auth.ts': ['authentication', 'authorization', 'persistence', 'api-contract', 'concurrency'],
      },
    })

    const result = parseRiskMap(raw, KNOWN_FILES)
    const tags = result['src/auth.ts']
    expect(tags).toHaveLength(5)
    expect(tags.every((t) => t.isHighRisk)).toBe(true)
  })
})
