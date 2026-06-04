import { Finding, RiskTag } from '../types';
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
export declare function parseFindings(raw: string, knownFiles: Set<string>): Finding[];
/**
 * Parses the `riskMap` key from a change mapper JSON response.
 *
 * Each entry maps a file path to an array of risk tag strings. Unknown files
 * and unknown tag values are discarded. High-risk tags are flagged automatically.
 *
 * Returns an empty map on any failure; never throws.
 */
export declare function parseRiskMap(raw: string, knownFiles: Set<string>): Record<string, RiskTag[]>;
//# sourceMappingURL=responseParser.d.ts.map