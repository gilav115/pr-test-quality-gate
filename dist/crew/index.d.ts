import { Config, CrewOutput, DeterministicChecks } from '../types';
import { PullRequestDiff } from '../diff';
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
export declare function runCrew(diff: PullRequestDiff, checks: DeterministicChecks, config: Config, workspaceRoot: string): Promise<CrewOutput>;
//# sourceMappingURL=index.d.ts.map