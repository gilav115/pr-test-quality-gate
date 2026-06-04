import { Config, ChangedArea, DeterministicChecks, ArtifactInventory, TestResult, AreaEvidenceScore } from '../types';
import { PullRequestDiff } from '../diff';
export declare function runDeterministicChecks(diff: PullRequestDiff, config: Config, workspaceRoot: string): Promise<DeterministicChecks>;
/**
 * Scores the evidence available for a single changed area.
 *
 * Non-production files score 100 immediately — they require no test evidence.
 * For production files, we accumulate a 0–100 score from verifiable signals:
 *   +20  related test file changed in this PR
 *   +30  related tests passing in supplied results (matched by file/classname)
 *   +8   tests passing in suite but no name match (weak assumption only)
 *   -35  related tests failing
 *   +30  ≥80% changed lines covered
 *   +12  50–79% covered
 *   -12  <50% covered
 *   -25  0% covered
 *   -15  critical path AND score < 50 (tightens the bar)
 *
 * hasCoverageGap is set when coverage data is present and coverage is < 50%.
 * Gaps list what would be needed to score higher but was not supplied.
 */
export declare function scoreAreaEvidence(area: ChangedArea, artifacts: ArtifactInventory, testResults: TestResult[]): AreaEvidenceScore;
/**
 * Returns true if any changed test file corresponds to the production file by name.
 * Strips test/spec suffixes before comparing so `foo.test.ts`, `foo.spec.ts`,
 * `foo_test.go`, and `FooTest.java` all match `foo`.
 * Uses exact base-name equality, not substring matching, to avoid false positives
 * (e.g. `user.ts` must not match `power-user.test.ts`).
 */
/**
 * Returns true if any changed test file has a name that corresponds to the
 * production file by base name (after stripping test/spec suffixes).
 *
 * No directory constraint is applied: mirrored test trees (`src/foo.ts` ↔
 * `test/foo.test.ts`) and deeply nested mirrors (`tests/unit/foo.test.ts`)
 * both register as evidence. This matches the common convention that a test
 * file's name — not its location — is what ties it to a source file.
 */
export declare function hasNearbyTestEvidence(productionFile: string, changedTestFiles: string[]): boolean;
//# sourceMappingURL=deterministic.d.ts.map