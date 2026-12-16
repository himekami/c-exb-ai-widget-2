/**
 * Anthropic adapter using the official SDK (@anthropic-ai/sdk) in the browser.
 *
 * - dangerouslyAllowBrowser is required for browser use. The key is the user's own, typed in at
 *   runtime and never stored in the app config (see DESIGN.md section 4).
 * - Assistant content blocks (including thinking blocks) are replayed unchanged.
 * - temperature is not sent (current Claude models reject sampling parameters).
 */
import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, BetaMessageParam, BetaTool, BetaToolResultBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { ProviderSettings } from '../settings'
import { type ChatMessage, type LlmAdapter, type LlmRequest, type LlmResponse, type StopReason, type ToolCall, LlmError, kindForStatus } from './types'

export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export interface AnthropicOptions {
  settings: ProviderSettings
  apiKey: string
  /** For tests: a custom fetch implementation. */
  fetchImpl?: (input: any, init?: any) => Promise<Response>
}

export class AnthropicAdapter implements LlmAdapter {
  readonly provider: ProviderSettings['type'] = 'anthropic'
  private readonly client: Anthropic
  private readonly settings: ProviderSettings

  constructor (opts: AnthropicOptions) {
    this.settings = opts.settings
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      dangerouslyAllowBrowser: true,
      baseURL: opts.settings.baseUrl.trim() || undefined,
      timeout: Math.max(1, opts.settings.timeoutSeconds) * 1000,
      maxRetries: 2,
      ...(opts.fetchImpl ? { fetch: opts.fetchImpl as any } : {})
    })
  }

  buildParams (req: LlmRequest): Record<string, any> {
    const s = this.settings
    const tools: BetaTool[] = req.tools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as BetaTool['input_schema'],
      ...(s.stream ? { eager_input_streaming: true } : {})
    }))
    const params: Record<string, any> = {
      model: s.model,
      max_tokens: s.maxTokens,
      system: req.system,
      messages: toAnthropicMessages(req.messages),
      ...(tools.length ? { tools } : {})
    }
    if (s.effort) params.output_config = { effort: s.effort }
    if (s.anthropicFallbacks) {
      params.betas = [ANTHROPIC_FALLBACK_BETA]
      params.fallbacks = 'default'
    }
    return params
  }

  async complete (req: LlmRequest): Promise<LlmResponse> {
    const params = this.buildParams(req)
    req.onRequestBody?.(params)
    let parseRetries = 0
    while (true) {
      try {
        const message = this.settings.stream
          ? await this.streamOnce(params, req)
          : await this.client.beta.messages.create(params as any, { signal: req.signal }) as BetaMessage
        return toResponse(message)
      } catch (e: any) {
        if (e instanceof LlmError) throw e
        if (e instanceof Anthropic.APIUserAbortError || e?.name === 'AbortError') throw new LlmError('Stopped.', undefined, 'aborted')
        if (e instanceof Anthropic.APIConnectionTimeoutError) throw new LlmError('The request to the AI provider timed out.', undefined, 'timeout')
        if (e instanceof Anthropic.APIConnectionError) throw new LlmError('Could not reach the Anthropic API. Check the network and the base URL.', undefined, 'network')
        if (e instanceof Anthropic.APIError) {
          const status = e.status ?? 0
          const kind = kindForStatus(status)
          const detail = (e as any).error?.error?.message ?? e.message
          const prefix = kind === 'auth' ? 'The API key was rejected' : kind === 'rate_limit' ? 'The provider rate limit was reached' : `The provider returned HTTP ${status}`
          throw new LlmError(`${prefix}: ${String(detail)}`, status, kind)
        }
        // A tool input that could not be parsed, or a connection dropped mid-stream: re-issue the turn (capped).
        if (parseRetries++ >= 2) throw new LlmError('The AI provider response could not be read.', undefined, 'parse')
      }
    }
  }

  private async streamOnce (params: Record<string, any>, req: LlmRequest): Promise<BetaMessage> {
    const stream = this.client.beta.messages.stream(params as any, { signal: req.signal })
    if (req.onText) stream.on('text', (delta: string) => req.onText?.(delta))
    return await stream.finalMessage() as BetaMessage
  }
}

export function toAnthropicMessages (messages: ChatMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      if (m.provider === 'anthropic' && Array.isArray(m.native)) {
        out.push({ role: 'assistant', content: m.native as any })
      } else {
        const content: any[] = []
        if (m.content) content.push({ type: 'text', text: m.content })
        for (const c of m.toolCalls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments })
        out.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '' }] })
      }
    } else {
      const content: BetaToolResultBlockParam[] = m.results.map(r => ({
        type: 'tool_result', tool_use_id: r.callId, content: r.content, ...(r.isError ? { is_error: true } : {})
      }))
      out.push({ role: 'user', content })
    }
  }
  return out
}

function toResponse (message: BetaMessage): LlmResponse {
  let text = ''
  const toolCalls: ToolCall[] = []
  for (const block of message.content as any[]) {
    if (block.type === 'text') text += block.text
    else if (block.type === 'tool_use') {
      const input = block.input
      const ok = input && typeof input === 'object' && !Array.isArray(input)
      toolCalls.push({ id: block.id, name: block.name, arguments: ok ? input : {}, parseError: ok ? undefined : 'Tool arguments must be a JSON object.' })
    }
  }
  return {
    text,
    toolCalls,
    stopReason: mapStop(message.stop_reason as string | null, toolCalls.length),
    native: message.content,
    usage: { inputTokens: message.usage?.input_tokens, outputTokens: message.usage?.output_tokens }
  }
}

function mapStop (reason: string | null, toolCount: number): StopReason {
  switch (reason) {
    case 'tool_use': return 'tool_calls'
    case 'max_tokens':
    case 'model_context_window_exceeded': return 'max_tokens'
    case 'refusal': return 'refusal'
    case 'end_turn':
    case 'stop_sequence': return toolCount ? 'tool_calls' : 'end'
    default: return toolCount ? 'tool_calls' : 'other'
  }
}
