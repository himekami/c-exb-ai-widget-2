/**
 * Provider-neutral chat types used by the orchestrator.
 * Each adapter converts these to its provider's wire format.
 */
import type { ProviderSettings } from '../settings'

export interface JsonSchema {
  type?: string | string[]
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: Array<string | number | boolean>
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  maxLength?: number
  additionalProperties?: boolean
}

export interface ToolSpec {
  name: string
  description: string
  parameters: JsonSchema
}

export interface ToolCall {
  id: string
  name: string
  /** Parsed arguments. Empty object when parsing failed (see parseError). */
  arguments: Record<string, unknown>
  parseError?: string
}

export interface ToolResult {
  callId: string
  name: string
  content: string
  isError?: boolean
}

export type ChatMessage =
  | { role: 'user', content: string }
  | {
      role: 'assistant'
      content: string
      toolCalls: ToolCall[]
      /** The provider's own content blocks, replayed unchanged (Anthropic thinking blocks must be). */
      native?: unknown
      provider?: string
    }
  | { role: 'tool_results', results: ToolResult[] }

export type StopReason = 'end' | 'tool_calls' | 'max_tokens' | 'refusal' | 'other'

export interface LlmRequest {
  system: string
  messages: ChatMessage[]
  tools: ToolSpec[]
  signal?: AbortSignal
  onText?: (delta: string) => void
  /** Called with the exact request body before it is sent (for the "What was sent" inspector). */
  onRequestBody?: (body: unknown) => void
}

export interface LlmResponse {
  text: string
  toolCalls: ToolCall[]
  stopReason: StopReason
  native?: unknown
  usage?: { inputTokens?: number, outputTokens?: number }
}

export interface LlmAdapter {
  readonly provider: ProviderSettings['type']
  complete: (req: LlmRequest) => Promise<LlmResponse>
}

/** Error with a message that is safe to show (never contains the key). */
export class LlmError extends Error {
  constructor (message: string, readonly status?: number, readonly kind: 'auth' | 'rate_limit' | 'network' | 'timeout' | 'aborted' | 'bad_request' | 'server' | 'parse' = 'server') {
    super(message)
    this.name = 'LlmError'
  }
}

export function kindForStatus (status: number): LlmError['kind'] {
  if (status === 401 || status === 403) return 'auth'
  if (status === 429) return 'rate_limit'
  if (status >= 400 && status < 500) return 'bad_request'
  return 'server'
}

export function safeJsonParse (text: string): { value?: Record<string, unknown>, error?: string } {
  if (!text || !text.trim()) return { value: {} }
  try {
    const v = JSON.parse(text)
    if (v && typeof v === 'object' && !Array.isArray(v)) return { value: v }
    return { error: 'Tool arguments must be a JSON object.' }
  } catch (e) {
    return { error: 'Tool arguments are not valid JSON.' }
  }
}
