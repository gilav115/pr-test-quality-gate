import { Finding, FindingType, FindingSeverity, RiskTag } from '../types'

const VALID_FINDING_TYPES = new Set<FindingType>([
  'evidence-based',
  'evidence-based-risk',
  'informational',
])
const VALID_SEVERITIES = new Set<FindingSeverity>(['blocking', 'warning', 'info'])

const VALID_RISK_TAGS = new Set<RiskTag['tag']>([
  'validation', 'authentication', 'authorization', 'persistence',
  'api-contract', 'error-handling', 'concurrency', 'configuration',
  'external-integration', 'state-transition', 'data-transformation',
  'test-only-change',
])
const HIGH_RISK_TAGS = new Set<RiskTag['tag']>([
  'authentication', 'authorization', 'persistence', 'api-contract', 'concurrency',
])

/**
 * Parses the raw JSON string returned by a specialist LLM call.
 *
 * Validation applied to each finding:
 *   * Required fields present and correct types
 *   * `type` and `severity` are known enum values
 *   * `evidence.file` is non-empty and present in `knownFiles`
 *
 * Findings that fail validation are silently dropped — the gate engine enforces
 * a second evidence pass before any finding influences the verdict.
 *
 * Returns an empty findings array on any parse failure; never throws.
 */
export function parseFindings(raw: string, knownFiles: Set<string>): Finding[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const obj = parsed as Record<string, unknown>
  if (!Array.isArray(obj.findings)) return []

  return obj.findings.flatMap((f) => {
    const finding = validateFinding(f, knownFiles)
    return finding ? [finding] : []
  })
}

/**
 * Parses the `riskMap` key from a change mapper JSON response.
 *
 * Each entry maps a file path to an array of risk tag strings. Unknown files
 * and unknown tag values are discarded. High-risk tags are flagged automatically.
 *
 * Returns an empty map on any failure; never throws.
 */
export function parseRiskMap(raw: string, knownFiles: Set<string>): Record<string, RiskTag[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const obj = parsed as Record<string, unknown>
  if (!obj.riskMap || typeof obj.riskMap !== 'object') return {}

  const riskMap: Record<string, RiskTag[]> = {}

  for (const [file, tags] of Object.entries(obj.riskMap as Record<string, unknown>)) {
    if (!knownFiles.has(file)) continue
    if (!Array.isArray(tags)) continue

    const validated: RiskTag[] = tags.flatMap((t) => {
      if (typeof t !== 'string' || !VALID_RISK_TAGS.has(t as RiskTag['tag'])) return []
      const tag = t as RiskTag['tag']
      return [{ tag, isHighRisk: HIGH_RISK_TAGS.has(tag) }]
    })

    if (validated.length > 0) riskMap[file] = validated
  }

  return riskMap
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function validateFinding(f: unknown, knownFiles: Set<string>): Finding | null {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null
  const obj = f as Record<string, unknown>

  if (typeof obj.id !== 'string' || !obj.id) return null
  if (!VALID_FINDING_TYPES.has(obj.type as FindingType)) return null
  if (!VALID_SEVERITIES.has(obj.severity as FindingSeverity)) return null
  if (typeof obj.summary !== 'string' || !obj.summary) return null

  const ev = obj.evidence as Record<string, unknown> | undefined
  if (!ev || typeof ev !== 'object') return null
  if (typeof ev.file !== 'string' || !ev.file) return null
  if (!knownFiles.has(ev.file)) return null

  const lineRange =
    ev.lineRange && typeof ev.lineRange === 'object'
      ? { start: Number((ev.lineRange as Record<string, unknown>).start), end: Number((ev.lineRange as Record<string, unknown>).end) }
      : undefined

  return {
    id: obj.id,
    type: obj.type as FindingType,
    severity: obj.severity as FindingSeverity,
    summary: obj.summary,
    evidence: {
      file: ev.file,
      lineRange,
      testCase: typeof ev.testCase === 'string' ? ev.testCase : undefined,
    },
  }
}
