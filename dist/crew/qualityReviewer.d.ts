import { SpecialistOutput, RiskTag } from '../types';
import { LLMClient } from './llm';
/**
 * Calls the Code and Test Quality Reviewer specialist.
 *
 * Builds an evidence pack from production and test code snippets, then identifies
 * test quality concerns that could reduce trust in the test evidence.
 *
 * On any LLM or parse failure, returns empty output so the pipeline continues.
 */
export declare function runQualityReviewer(client: LLMClient, model: string, changedFiles: string[], riskMap: Record<string, RiskTag[]>, codeSnippets: Record<string, string>, instructions?: string): Promise<SpecialistOutput>;
//# sourceMappingURL=qualityReviewer.d.ts.map