import { describe, expect, it } from 'vitest'
import { createAdapter, keyRequired, type ChatMessage, type LlmRequest } from '../widgets/ai-assistant/src/core/llm'
import { DEFAULT_SETTINGS, type ProviderSettings } from '../widgets/ai-assistant/src/core/settings'
import { readSse } from '../widgets/ai-assistant/src/core/llm/sse'

interface Captured { url: string, headers: Record<string, string>, body: any }

function mockFetch (responder: (c: Captured) => Response): { fetchImpl: any, calls: Captured[] } {
  const calls: Captured[] = []
  const fetchImpl = async (input: any, init: any) => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k.toLowerCase()] = v })
    const c = { url: String(input?.url ?? input), headers, body: init?.body ? JSON.parse(init.body) : undefined }
    calls.push(c)
    return responder(c)
  }
  return { fetchImpl, calls }
}

function sseResponse (events: Array<{ event?: string, data: any }>): Response {
  const text = events.map(e => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  const body = new ReadableStream<Uint8Array>({
    start (ctrl) {
      // Split into small chunks to exercise buffering across reads.
      for (let i = 0; i < bytes.length; i += 17) ctrl.enqueue(bytes.slice(i, i + 17))
      ctrl.close()
    }
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const TOOLS = [{ name: 'stats_summary', description: 'd', parameters: { type: 'object', properties: { layer: { type: 'string' } }, required: ['layer'] } }]

const HISTORY: ChatMessage[] = [
  { role: 'user', content: 'Summarise G1' },
  { role: 'assistant', content: 'Checking.', toolCalls: [{ id: 'c1', name: 'stats_summary', arguments: { layer: 'L1' } }] },
  { role: 'tool_results', results: [{ callId: 'c1', name: 'stats_summary', content: '{"n":5}' }] }
]

function settings (over: Partial<ProviderSettings>): ProviderSettings {
  return { ...DEFAULT_SETTINGS.provider, ...over }
}

function request (over: Partial<LlmRequest> = {}): LlmRequest {
  return { system: 'SYS', messages: HISTORY, tools: TOOLS, ...over }
}

describe('OpenAI-compatible adapter', () => {
  it('builds the request and parses a non-streamed tool call', async () => {
    const { fetchImpl, calls } = mockFetch(() => Response.json({
      choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 't9', type: 'function', function: { name: 'stats_summary', arguments: '{"layer":"L1"}' } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 3 }
    }))
    const a = createAdapter({ settings: settings({ type: 'openai-compatible', model: 'gpt-x', baseUrl: 'https://llm.example.com/v1/', stream: false, maxTokensParam: 'max_completion_tokens' }), apiKey: 'sk-test', fetchImpl })
    let sent: any
    const res = await a.complete(request({ onRequestBody: b => { sent = b } }))
    expect(calls[0].url).toBe('https://llm.example.com/v1/chat/completions')
    expect(calls[0].headers.authorization).toBe('Bearer sk-test')
    const body = calls[0].body
    expect(body).toEqual(sent)
    expect(body.messages[0]).toEqual({ role: 'system', content: 'SYS' })
    expect(body.messages[2].tool_calls[0].function.arguments).toBe('{"layer":"L1"}')
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"n":5}' })
    expect(body.max_completion_tokens).toBe(DEFAULT_SETTINGS.provider.maxTokens)
    expect('temperature' in body).toBe(false)
    expect(body.tools[0].function.name).toBe('stats_summary')
    expect(JSON.stringify(sent)).not.toContain('sk-test')
    expect(res.stopReason).toBe('tool_calls')
    expect(res.toolCalls[0]).toEqual({ id: 't9', name: 'stats_summary', arguments: { layer: 'L1' }, parseError: undefined })
  })

  it('streams text and assembles tool call fragments', async () => {
    const { fetchImpl } = mockFetch(() => sseResponse([
      { data: { choices: [{ delta: { content: 'Hel' } }] } },
      { data: { choices: [{ delta: { content: 'lo' } }] } },
      { data: { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'stats_', arguments: '{"lay' } }] } }] } },
      { data: { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'summary', arguments: 'er":"L2"}' } }] } }] } },
      { data: { choices: [{ delta: {}, finish_reason: 'tool_calls' }] } },
      { data: '[DONE]' }
    ]))
    const a = createAdapter({ settings: settings({ type: 'openai-compatible', model: 'm', baseUrl: 'http://localhost:11434/v1', stream: true, temperature: 0.2 }), apiKey: '', fetchImpl })
    const deltas: string[] = []
    const res = await a.complete(request({ onText: d => deltas.push(d) }))
    expect(deltas.join('')).toBe('Hello')
    expect(res.text).toBe('Hello')
    expect(res.toolCalls).toEqual([{ id: 'a', name: 'stats_summary', arguments: { layer: 'L2' }, parseError: undefined }])
  })

  it('maps HTTP errors to safe messages', async () => {
    const { fetchImpl } = mockFetch(() => new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), { status: 401 }))
    const a = createAdapter({ settings: settings({ type: 'openai-compatible', model: 'm', baseUrl: 'https://x/v1', stream: false }), apiKey: 'sk-secret', fetchImpl })
    await expect(a.complete(request())).rejects.toMatchObject({ kind: 'auth' })
    await expect(a.complete(request())).rejects.not.toThrow(/sk-secret/)
  })

  it('knows when a key is needed', () => {
    expect(keyRequired(settings({ type: 'openai-compatible', baseUrl: 'http://localhost:1234/v1' }))).toBe(false)
    expect(keyRequired(settings({ type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1' }))).toBe(true)
    expect(keyRequired(settings({ type: 'anthropic' }))).toBe(true)
  })
})

describe('OpenRouter adapter', () => {
  it('uses the OpenRouter endpoint and attribution headers', async () => {
    const { fetchImpl, calls } = mockFetch(() => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }))
    const a = createAdapter({ settings: settings({ type: 'openrouter', model: 'some/model', baseUrl: '', stream: false }), apiKey: 'or-key', fetchImpl, appTitle: 'Peta Bandar' })
    const res = await a.complete(request())
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0].headers['x-title']).toBe('Peta Bandar')
    expect(res.text).toBe('ok')
    expect(res.stopReason).toBe('end')
  })
})

describe('Anthropic adapter (official SDK)', () => {
  const message = {
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 'tu_1', name: 'stats_summary', input: { layer: 'L1' } }],
    stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 12, output_tokens: 7 }
  }

  it('sends a browser request with fallbacks and parses tool use (non-streaming)', async () => {
    const { fetchImpl, calls } = mockFetch(() => Response.json(message))
    const a = createAdapter({ settings: settings({ type: 'anthropic', model: 'claude-opus-5-5', stream: false, effort: 'high', temperature: 0.5 }), apiKey: 'sk-ant-test', fetchImpl })
    const res = await a.complete(request())
    const c = calls[0]
    expect(c.url.startsWith('https://api.anthropic.com/v1/messages')).toBe(true)
    expect(c.headers['x-api-key'] ?? c.headers.authorization).toMatch(/sk-ant-test/)
    expect(c.headers['anthropic-version']).toBeTruthy()
    expect(c.headers['anthropic-dangerous-direct-browser-access']).toBe('true')
    expect(c.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01')
    expect(c.body.fallbacks).toBe('default')
    expect(c.body.system).toBe('SYS')
    expect(c.body.output_config).toEqual({ effort: 'high' })
    expect('temperature' in c.body).toBe(false)
    expect('thinking' in c.body).toBe(false)
    expect(c.body.tools[0]).toMatchObject({ name: 'stats_summary', input_schema: TOOLS[0].parameters })
    expect(c.body.messages[1].content[1]).toEqual({ type: 'tool_use', id: 'c1', name: 'stats_summary', input: { layer: 'L1' } })
    expect(c.body.messages[2].content[0]).toEqual({ type: 'tool_result', tool_use_id: 'c1', content: '{"n":5}' })
    expect(res.text).toBe('Let me check.')
    expect(res.stopReason).toBe('tool_calls')
    expect(res.toolCalls).toEqual([{ id: 'tu_1', name: 'stats_summary', arguments: { layer: 'L1' }, parseError: undefined }])
    expect(res.native).toEqual(message.content)
  })

  it('replays native assistant blocks unchanged and streams text', async () => {
    const events = [
      { event: 'message_start', data: { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 0 } } } },
      { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'G1 is ' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'largest.' } } },
      { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } } },
      { event: 'message_stop', data: { type: 'message_stop' } }
    ]
    const { fetchImpl, calls } = mockFetch(() => sseResponse(events))
    const a = createAdapter({ settings: settings({ type: 'anthropic', model: 'claude-opus-5-5', stream: true, anthropicFallbacks: false }), apiKey: 'k', fetchImpl })
    const history: ChatMessage[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Let me check.', toolCalls: [{ id: 'tu_1', name: 'stats_summary', arguments: { layer: 'L1' } }], native: message.content, provider: 'anthropic' },
      { role: 'tool_results', results: [{ callId: 'tu_1', name: 'stats_summary', content: '{}', isError: true }] }
    ]
    const deltas: string[] = []
    const res = await a.complete(request({ messages: history, onText: d => deltas.push(d) }))
    expect(deltas.join('')).toBe('G1 is largest.')
    expect(res.text).toBe('G1 is largest.')
    expect(res.stopReason).toBe('end')
    const body = calls[0].body
    expect(body.stream).toBe(true)
    expect(body.messages[1].content).toEqual(message.content)
    expect(body.messages[2].content[0].is_error).toBe(true)
    expect(body.tools[0].eager_input_streaming).toBe(true)
    expect('fallbacks' in body).toBe(false)
  })

  it('maps API errors without exposing the key', async () => {
    const { fetchImpl } = mockFetch(() => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } }))
    const a = createAdapter({ settings: settings({ type: 'anthropic', model: 'claude-opus-5-5', stream: false }), apiKey: 'sk-ant-secret', fetchImpl })
    const err: any = await a.complete(request()).catch(e => e)
    expect(err.kind).toBe('auth')
    expect(err.message).not.toContain('sk-ant-secret')
  })

  it('reports refusals', async () => {
    const { fetchImpl } = mockFetch(() => Response.json({ ...message, content: [{ type: 'text', text: '' }], stop_reason: 'refusal' }))
    const a = createAdapter({ settings: settings({ type: 'anthropic', model: 'claude-opus-5-5', stream: false }), apiKey: 'k', fetchImpl })
    expect((await a.complete(request())).stopReason).toBe('refusal')
  })
})

describe('SSE reader', () => {
  it('handles CRLF separators and multi-line data', async () => {
    const text = 'event: a\r\ndata: one\r\ndata: two\r\n\r\n: comment\n\ndata: three\n\n'
    const body = new Response(text).body!
    const out = []
    for await (const ev of readSse(body)) out.push(ev)
    expect(out).toEqual([{ event: 'a', data: 'one\ntwo' }, { event: undefined, data: 'three' }])
  })
})
