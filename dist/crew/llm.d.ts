import { Config, LLMProvider, SpecialistConfig } from '../types';
export interface LLMMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}
/**
 * Thin abstraction over LLM providers.
 * Injected into specialist functions so tests can substitute a mock without
 * touching provider SDKs.
 */
export interface LLMClient {
    chat(messages: LLMMessage[], model: string): Promise<string>;
}
/**
 * Resolves the API key for `provider`.
 * Resolution order: environment variable → `configKey` argument.
 * Committing keys in config files is supported but discouraged.
 */
export declare function resolveApiKey(provider: LLMProvider, configKey?: string): string;
/**
 * Creates an LLMClient for a specific specialist, resolving provider, model, and
 * API key from the specialist config first, then falling back to crew-level defaults.
 */
export declare function createClientFromConfig(config: Config, specialistConfig: SpecialistConfig): {
    client: LLMClient;
    model: string;
};
/** Creates a raw LLM client for the given provider and API key. */
export declare function createLLMClient(provider: LLMProvider, apiKey: string): LLMClient;
//# sourceMappingURL=llm.d.ts.map