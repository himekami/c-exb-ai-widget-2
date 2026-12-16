/**
 * OpenAI-compatible Chat Completions adapter (OpenAI, Azure OpenAI, Ollama, vLLM, LM Studio, ...).
 * Also the base for the OpenRouter adapter.
 */
import type { ProviderSettings } from '../settings'
import { readSse } from './sse'
import {
  type ChatMessage, type LlmAdapter, type LlmRequest, type LlmResponse, type StopReason, type ToolCall,
  LlmError, kindForStatus, safeJsonParse
} from './types'

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface OpenAiOptions {
  settings: ProviderSettings
  apiKey: string
  fetchImpl?: FetchLike
}

export class OpenAiCompatibleAdapter implements LlmAdapter {
  readonly provider: ProviderSettings['type'] = 'openai-compatible'
  protected readonly settings: ProviderSettings
  protected readonly apiKey: string
  protected readonly fetchImpl: FetchLike

  constructor (opts: OpenAiOptions) {
    this.settings = opts.settings
    this.apiKey = opts.apiKey
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init))
  }

  protected endpoint (): string {
    return this.settings.baseUrl.trim().replace(/\/+$/, '') + '/chat/completions'
  }

  protected headers (): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`
    return h
  }

  buildBody (req: LlmRequest): Record<string, unknown> {
    const s = this.settings
    const body: Record<string, unknown> = {
      model: s.model,
      messages: [{ role: 'system', content: req.system }, ...toOpenAiMessages(req.messages)]
    }
    body[s.maxTokensParam || 'max_tokens'] = s.maxTokens
    if (s.temperature !== null && s.temperature !== undefined) body.temperature = s.temperature
    if (req.tools.length) {
      body.tools = req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
      body.tool_choice = 'auto'
    }
    if (s.stream) {
      body.stream = true
      body.stream_options = { include_usage: true }
    }
    return body
  }

  async complete (req: LlmRequest): Promise<LlmResponse> {
    const body = this.buildBody(req)
    req.onRequestBody?.(body)
    const { signal, cleanup, timedOut } = withTimeout(req.signal, this.settings.timeoutSeconds)
    let res: Response
    try {
      res = await this.fetchImpl(this.endpoint(), { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal })
    } catch (e: any) {
      cleanup()
      throw networkError(e, timedOut())
    }
    try {
      if (!res.ok) throw await httpError(res)
      const contentType = res.headers.get('content-type') ?? ''
      if (this.settings.stream && res.body && contentType.includes('text/event-stream')) {
        return await this.readStream(res.body, req, signal)
      }
      const json: any = await res.json()
      return parseCompletion(json)
    } catch (e: any) {
      if (e instanceof LlmError) throw e
      throw networkError(e, timedOut())
    } finally {
      cleanup()
    }
  }

  private async readStream (stream: ReadableStream<Uint8Array>, req: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
    let text = ''
    let finish: string | null = null
    const calls = new Map<number, { id: string, name: string, args: string }>()
    let usage: LlmResponse['usage']
    for await (const ev of readSse(stream, signal)) {
      if (ev.data === '[DONE]') break
      let chunk: any
      try { chunk = JSON.parse(ev.data) } catch { continue }
      if (chunk.error) throw new LlmError(String(chunk.error.message ?? 'Provider error'), undefined, 'server')
      if (chunk.usage) usage = { inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens }
      const choice = chunk.choices?.[0]
      if (!choice) continue
      const delta = choice.delta ?? {}
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content
        req.onText?.(delta.content)
      }
      for (const tc of delta.tool_calls ?? []) {
        const idx = typeof tc.index === 'number' ? tc.index : calls.size
        const cur = calls.get(idx) ?? { id: '', name: '', args: '' }
        if (tc.id) cur.id = tc.id
        if (tc.function?.name) cur.name += tc.function.name
        if (tc.function?.arguments) cur.args += tc.function.arguments
        calls.set(idx, cur)
      }
      if (choice.finish_reason) finish = choice.finish_reason
    }
    const toolCalls: ToolCall[] = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => toToolCall(c.id || `call_${i}`, c.name, c.args))
    return { text, toolCalls, stopReason: mapFinish(finish, toolCalls.length), usage }
  }
}

export function toOpenAiMessages (messages: ChatMessage[]): any[] {
  const out: any[] = []
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content })
    else if (m.role === 'assistant') {
      const msg: any = { role: 'assistant', content: m.content || null }
      if (m.toolCalls.length) {
        msg.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } }))
      }
      out.push(msg)
    } else {
      for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.callId, content: r.content })
    }
  }
  return out
}

function toToolCall (id: string, name: string, args: string): ToolCall {
  const parsed = safeJsonParse(args)
  return { id, name, arguments: parsed.value ?? {}, parseError: parsed.error }
}

function parseCompletion (json: any): LlmResponse {
  const choice = json?.choices?.[0]
  if (!choice) throw new LlmError('The provider returned no answer.', undefined, 'parse')
  const msg = choice.message ?? {}
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc: any, i: number) =>
    toToolCall(tc.id ?? `call_${i}`, tc.function?.name ?? '', typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {})))
  const text = typeof msg.content === 'string' ? msg.content : ''
  return {
    text,
    toolCalls,
    stopReason: mapFinish(choice.finish_reason, toolCalls.length),
    usage: json.usage ? { inputTokens: json.usage.prompt_tokens, outputTokens: json.usage.completion_tokens } : undefined
  }
}

function mapFinish (finish: string | null | undefined, toolCount: number): StopReason {
  if (finish === 'tool_calls' || finish === 'function_call') return 'tool_calls'
  if (finish === 'length') return 'max_tokens'
  if (finish === 'content_filter') return 'refusal'
  if (toolCount > 0) return 'tool_calls'
  if (finish === 'stop' || finish === null || finish === undefined) return 'end'
  return 'other'
}

export function withTimeout (outer: AbortSignal | undefined, seconds: number): { signal: AbortSignal, cleanup: () => void, timedOut: () => boolean } {
  const ctrl = new AbortController()
  let timed = false
  const onAbort = (): void => { ctrl.abort() }
  if (outer) {
    if (outer.aborted) ctrl.abort()
    else outer.addEventListener('abort', onAbort, { once: true })
  }
  const timer = seconds > 0 ? setTimeout(() => { timed = true; ctrl.abort() }, seconds * 1000) : undefined
  return {
    signal: ctrl.signal,
    cleanup: () => { if (timer) clearTimeout(timer); outer?.removeEventListener('abort', onAbort) },
    timedOut: () => timed
  }
}

export async function httpError (res: Response): Promise<LlmError> {
  let detail = ''
  try {
    const text = await res.text()
    try {
      const j = JSON.parse(text)
      detail = j?.error?.message ?? j?.message ?? (typeof j?.error === 'string' ? j.error : '')
    } catch { detail = text.slice(0, 300) }
  } catch { /* ignore */ }
  const kind = kindForStatus(res.status)
  const prefix = kind === 'auth' ? 'The API key was rejected' : kind === 'rate_limit' ? 'The provider rate limit was reached' : `The provider returned HTTP ${res.status}`
  return new LlmError(detail ? `${prefix}: ${detail}` : `${prefix}.`, res.status, kind)
}

export function networkError (e: any, timedOut: boolean): LlmError {
  if (timedOut) return new LlmError('The request to the AI provider timed out.', undefined, 'timeout')
  if (e?.name === 'AbortError') return new LlmError('Stopped.', undefined, 'aborted')
  return new LlmError('Could not reach the AI provider. Check the network, the base URL and that the provider allows browser (CORS) requests.', undefined, 'network')
}
