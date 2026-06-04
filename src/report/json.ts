import { Report } from '../types'

/**
 * Serialises the report to a formatted JSON string.
 * `CoverageMap` uses `Set<number>` internally; this converts each set to a sorted
 * array so the output is valid JSON and deterministic across runs.
 */
export function renderJSON(report: Report): string {
  const serialisable = {
    ...report,
    changedAreas: report.changedAreas.map((a) => ({
      ...a,
      coveredLines: a.coveredLines ? [...a.coveredLines].sort((x, y) => x - y) : null,
    })),
  }
  return JSON.stringify(serialisable, null, 2)
}
