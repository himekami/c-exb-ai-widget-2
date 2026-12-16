/**
 * Widget configuration (plain types, no jimu imports so the core can be unit tested).
 * src/config.ts wraps these in Immutable types for Experience Builder.
 */

export type ProviderType = 'openai-compatible' | 'anthropic' | 'openrouter'

export type ToolGroup = 'discovery' | 'statistics' | 'map' | 'infographics'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ProviderSettings {
  type: ProviderType
  model: string
  /** Base URL. Used by openai-compatible (required) and openrouter/anthropic (optional override). */
  baseUrl: string
  maxTokens: number
  timeoutSeconds: number
  stream: boolean
  /** OpenAI-compatible / OpenRouter only. null = do not send (some models reject it). */
  temperature: number | null
  /** OpenAI-compatible only: newer OpenAI models expect max_completion_tokens. */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens'
  /** Anthropic only: output_config.effort. null = model default. */
  effort: Effort | null
  /** Anthropic only: server-side fallback when a request is declined (beta). */
  anthropicFallbacks: boolean
}

export interface GuardrailSettings {
  /** 'gis' = stay on GIS and data analysis topics; 'open' = no topic restriction. */
  topicScope: 'gis' | 'open'
  /** Layer titles or ids (glob patterns) the assistant may use. Empty = all layers in the map. */
  allowedLayers: string[]
  /** Field name patterns that are never queried or shown to the LLM. */
  deniedFields: string[]
  /** Groups smaller than this are suppressed. */
  minGroupSize: number
  /** Allow min/max values (they can reveal a single record). */
  allowExtremes: boolean
  /** Fields whose values may be sent as-is (e.g. YEAR). All other group/category values are coded. */
  unmaskedFields: string[]
  maxFeatures: number
  maxToolCallsPerTurn: number
  maxTurns: number
  requestsPerMinute: number
  enabledToolGroups: ToolGroup[]
  confirmMapActions: boolean
  /** Warn before sending text that looks like an IC number, phone number or e-mail address. */
  piiCheck: boolean
  blockedPhrases: string[]
  refusalMessage: string
  maxWhereLength: number
  toolTimeoutSeconds: number
}

export interface UiSettings {
  welcomeMessage: string
  suggestedPrompts: string[]
  showToolCards: boolean
  showInspector: boolean
}

export interface WidgetSettings {
  provider: ProviderSettings
  systemPrompt: string
  guardrails: GuardrailSettings
  ui: UiSettings
}

export const PROVIDER_DEFAULTS: Record<ProviderType, Pick<ProviderSettings, 'model' | 'baseUrl'>> = {
  'openai-compatible': { model: '', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { model: 'claude-opus-5-5', baseUrl: '' },
  openrouter: { model: '', baseUrl: 'https://openrouter.ai/api/v1' }
}

export const DEFAULT_SYSTEM_PROMPT = [
  'You are the GIS assistant for the app "{appTitle}". Today is {date}.',
  'Help users explore and analyse the map layers, explain results in plain language,',
  'and suggest useful next steps such as a chart, a filter or a hot spot analysis.',
  'Keep answers short and reply in the language the user writes in.'
].join(' ')

export const DEFAULT_SETTINGS: WidgetSettings = {
  provider: {
    type: 'anthropic',
    model: PROVIDER_DEFAULTS.anthropic.model,
    baseUrl: '',
    maxTokens: 16000,
    timeoutSeconds: 120,
    stream: true,
    temperature: null,
    maxTokensParam: 'max_tokens',
    effort: null,
    anthropicFallbacks: true
  },
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  guardrails: {
    topicScope: 'gis',
    allowedLayers: [],
    deniedFields: ['*password*', '*ic_no*', '*nric*', '*mykad*', '*ssn*', '*phone*', '*email*', '*e_mail*', '*passport*'],
    minGroupSize: 5,
    allowExtremes: false,
    unmaskedFields: [],
    maxFeatures: 50000,
    maxToolCallsPerTurn: 8,
    maxTurns: 50,
    requestsPerMinute: 20,
    enabledToolGroups: ['discovery', 'statistics', 'map', 'infographics'],
    confirmMapActions: false,
    piiCheck: true,
    blockedPhrases: [],
    refusalMessage: 'Sorry, I can only help with questions about this map and its data.',
    maxWhereLength: 1000,
    toolTimeoutSeconds: 60
  },
  ui: {
    welcomeMessage: '',
    suggestedPrompts: [],
    showToolCards: true,
    showInspector: true
  }
}

/** Merge a partial (possibly older) config with the defaults. */
export function resolveSettings (partial: any): WidgetSettings {
  const p = partial && typeof partial.asMutable === 'function' ? partial.asMutable({ deep: true }) : (partial ?? {})
  const type: ProviderType = p.provider?.type ?? DEFAULT_SETTINGS.provider.type
  const provider: ProviderSettings = { ...DEFAULT_SETTINGS.provider, ...PROVIDER_DEFAULTS[type], ...stripUndefined(p.provider ?? {}) }
  return {
    provider,
    systemPrompt: typeof p.systemPrompt === 'string' && p.systemPrompt.trim() ? p.systemPrompt : DEFAULT_SETTINGS.systemPrompt,
    guardrails: { ...DEFAULT_SETTINGS.guardrails, ...stripUndefined(p.guardrails ?? {}) },
    ui: { ...DEFAULT_SETTINGS.ui, ...stripUndefined(p.ui ?? {}) }
  }
}

function stripUndefined<T extends object> (o: T): Partial<T> {
  const out: any = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v
  return out
}

/** Problems that stop the assistant from running; shown in the widget and the settings panel. */
export function validateProvider (p: ProviderSettings): string[] {
  const errors: string[] = []
  if (!p.model.trim()) errors.push('modelRequired')
  if (p.type === 'openai-compatible' && !/^https?:\/\//i.test(p.baseUrl.trim())) errors.push('baseUrlRequired')
  if (p.baseUrl.trim() && !/^https?:\/\//i.test(p.baseUrl.trim())) errors.push('baseUrlInvalid')
  return errors
}
