import { ChangeMapperOutput, ChangedArea } from '../types';
import { LLMClient } from './llm';
/**
 * Calls the Change and Risk Mapper specialist.
 *
 * Builds an evidence pack from the changed files and their patches, sends it
 * to the LLM, and returns parsed risk tags plus any high-risk findings.
 *
 * On any LLM or parse failure, returns empty output so the pipeline continues.
 */
export declare function runChangeMapper(client: LLMClient, model: string, changedAreas: ChangedArea[], patches: Record<string, string>, instructions?: string): Promise<ChangeMapperOutput>;
//# sourceMappingURL=changeMapper.d.ts.map