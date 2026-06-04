import { SpecialistOutput, RiskTag, TestResult, ArtifactInventory } from '../types';
import { LLMClient } from './llm';
/**
 * Calls the Test Evidence Analyst specialist.
 *
 * Builds an evidence pack from the risk map, test results, and coverage data,
 * then evaluates evidence quality for each changed production file.
 *
 * On any LLM or parse failure, returns empty output so the pipeline continues.
 */
export declare function runEvidenceAnalyst(client: LLMClient, model: string, changedFiles: string[], riskMap: Record<string, RiskTag[]>, testResults: TestResult[], artifacts: ArtifactInventory, testFileSnippets: Record<string, string>, instructions?: string): Promise<SpecialistOutput>;
//# sourceMappingURL=evidenceAnalyst.d.ts.map