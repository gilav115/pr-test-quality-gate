import * as core from '@actions/core'
import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { Config, LLMProvider, SpecialistConfig } from '../types'

const LLM_TIMEOUT_MS = 60_000

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * Thin abstraction over LLM providers.
 * Injected into specialist functions so tests can substitute a mock without
 * touching provider SDKs.
 */
export interface LLMClient {
  chat(messages: LLMMessage[], model: string): Promise<string>
}

/**
 * Resolves the API key for `provider`.
 * Resolution order: environment variable → `configKey` argument.
 * Committing keys in config files is supported but discouraged.
 */
export function resolveApiKey(provider: LLMProvider, configKey?: string): string {
  const envVar = provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'
  const key = process.env[envVar] ?? configKey
  if (!key) {
    throw new Error(
      `No API key for provider "${provider}". Set ${envVar} in the environment.`
    )
  }
  core.setSecret(key)
  return key
}

/**
 * Creates an LLMClient for a specific specialist, resolving provider, model, and
 * API key from the specialist config first, then falling back to crew-level defaults.
 */
export function createClientFromConfig(
  config: Config,
  specialistConfig: SpecialistConfig,
): { client: LLMClient; model: string } {
  const provider = specialistConfig.provider ?? config.crew.provider
  const model = specialistConfig.model ?? config.crew.defaultModel
  const apiKey = resolveApiKey(provider, specialistConfig.apiKey)
  return { client: createLLMClient(provider, apiKey), model }
}

/** Creates a raw LLM client for the given provider and API key. */
export function createLLMClient(provider: LLMProvider, apiKey: string): LLMClient {
  if (provider === 'openai') return new OpenAIClient(apiKey)
  return new AnthropicClient(apiKey)
}

// ---------------------------------------------------------------------------
// Provider implementations
// ---------------------------------------------------------------------------

class OpenAIClient implements LLMClient {
  private readonly openai: OpenAI

  constructor(apiKey: string) {
    this.openai = new OpenAI({ apiKey })
  }

  async chat(messages: LLMMessage[], model: string): Promise<string> {
    const call = this.openai.chat.completions.create({
      model,
      messages,
      response_format: { type: 'json_object' },
      temperature: 0,
    })
    const response = await withTimeout(call, LLM_TIMEOUT_MS, `OpenAI/${model}`)
    return response.choices[0]?.message?.content ?? ''
  }
}

class AnthropicClient implements LLMClient {
  private readonly anthropic: Anthropic

  constructor(apiKey: string) {
    this.anthropic = new Anthropic({ apiKey })
  }

  async chat(messages: LLMMessage[], model: string): Promise<string> {
    const systemPrompt = messages.find((m) => m.role === 'system')?.content ?? ''
    const turns = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const call = this.anthropic.messages.create({
      model,
      system: systemPrompt,
      messages: turns,
      max_tokens: 4096,
      temperature: 0,
    })
    const response = await withTimeout(call, LLM_TIMEOUT_MS, `Anthropic/${model}`)

    const block = response.content[0]
    return block?.type === 'text' ? block.text : ''
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
