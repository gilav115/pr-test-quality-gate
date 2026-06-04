import { GateDecision, DeterministicChecks, Config, CrewOutput } from '../types';
/**
 * Central gate engine. Collects findings from deterministic checks and (optionally)
 * the AI crew, strips any finding that lacks an evidence reference, applies all
 * configured policy rules, and returns the final verdict.
 *
 * The gate is deterministic: given the same inputs and config it always produces
 * the same verdict. The AI crew adds qualitative findings; the gate engine does not
 * reason, it only enforces policy against validated evidence.
 */
export declare function applyGatePolicy(checks: DeterministicChecks, config: Config, crew: CrewOutput | null, crewFailed?: boolean): GateDecision;
/** Shared rounding used by both threshold decisions and report rendering. */
export declare function computeLineCoveragePct(covered: number, total: number): number;
//# sourceMappingURL=decision.d.ts.map