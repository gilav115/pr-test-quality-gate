import { Report } from '../types';
/**
 * Serialises the report to a formatted JSON string.
 * `CoverageMap` uses `Set<number>` internally; this converts each set to a sorted
 * array so the output is valid JSON and deterministic across runs.
 */
export declare function renderJSON(report: Report): string;
//# sourceMappingURL=json.d.ts.map