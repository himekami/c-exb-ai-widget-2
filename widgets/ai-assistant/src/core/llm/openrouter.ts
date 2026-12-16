/** OpenRouter adapter: OpenAI Chat Completions format with OpenRouter's attribution headers. */
import { OpenAiCompatibleAdapter, type OpenAiOptions } from './openai-compatible'
import type { ProviderSettings } from '../settings'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

export class OpenRouterAdapter extends OpenAiCompatibleAdapter {
  override readonly provider: ProviderSettings['type'] = 'openrouter'
  private readonly appTitle: string
  private readonly referer: string

  constructor (opts: OpenAiOptions & { appTitle?: string, referer?: string }) {
    super(opts)
    this.appTitle = opts.appTitle ?? 'ArcGIS Experience Builder AI Assistant'
    this.referer = opts.referer ?? (typeof window !== 'undefined' ? window.location.origin : '')
  }

  protected override endpoint (): string {
    const base = this.settings.baseUrl.trim() || OPENROUTER_BASE_URL
    return base.replace(/\/+$/, '') + '/chat/completions'
  }

  protected override headers (): Record<string, string> {
    const h = super.headers()
    if (this.referer) h['HTTP-Referer'] = this.referer
    if (this.appTitle) h['X-Title'] = this.appTitle.replace(/[^\x20-\x7E]/g, '').slice(0, 100)
    return h
  }
}
