import type { ProviderSettings } from '../settings'
import { AnthropicAdapter } from './anthropic'
import { OpenAiCompatibleAdapter, type FetchLike } from './openai-compatible'
import { OpenRouterAdapter } from './openrouter'
import type { LlmAdapter } from './types'

export * from './types'

export interface AdapterOptions {
  settings: ProviderSettings
  apiKey: string
  appTitle?: string
  fetchImpl?: FetchLike
}

export function createAdapter (opts: AdapterOptions): LlmAdapter {
  switch (opts.settings.type) {
    case 'anthropic':
      return new AnthropicAdapter({ settings: opts.settings, apiKey: opts.apiKey, fetchImpl: opts.fetchImpl as any })
    case 'openrouter':
      return new OpenRouterAdapter({ settings: opts.settings, apiKey: opts.apiKey, fetchImpl: opts.fetchImpl, appTitle: opts.appTitle })
    default:
      return new OpenAiCompatibleAdapter({ settings: opts.settings, apiKey: opts.apiKey, fetchImpl: opts.fetchImpl })
  }
}

/** Local OpenAI-compatible servers (Ollama, LM Studio) usually need no key. */
export function keyRequired (settings: ProviderSettings): boolean {
  if (settings.type !== 'openai-compatible') return true
  return !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(settings.baseUrl.trim() + '/')
}
