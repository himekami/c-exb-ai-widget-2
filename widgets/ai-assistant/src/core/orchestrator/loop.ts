/**
 * The chat loop: user text -> guardrail checks -> masking -> LLM -> tool calls (run locally) -> LLM ...
 * Only masked text, the layer catalog, tool schemas and aggregate tool results are sent.
 */
import type { ChatMessage, LlmAdapter, ToolCall, ToolResult } from '../llm/types'
import { LlmError } from '../llm/types'
import type { WidgetSettings } from '../settings'
import type { DataService } from '../data/service'
import type { CategoryMasker } from '../privacy/masker'
import type { MapController } from '../map/controller'
import { RateLimiter, containsBlockedPhrase, detectPii, type PiiKind } from '../privacy/guard'
import { ResultStore, type ToolContext, type ToolDef, type ToolView, activeTools, toSpecs, validateArgs } from '../tools'
import { buildSystemPrompt, type PromptVars } from './prompt'
import type { VizText } from '../viz/text'

export interface OrchestratorDeps {
  adapter: LlmAdapter
  settings: WidgetSettings
  data: DataService
  masker: CategoryMasker
  map: MapController | null
  promptVars: PromptVars
  now?: () => number
  /** Chart wording in the app language. */
  vizText?: VizText
}

export interface ToolEvent {
  id: string
  name: string
  /** Arguments with codes turned back into names (display only). */
  args: Record<string, unknown>
  status: 'running' | 'done' | 'error' | 'declined'
  summary?: string
  error?: string
  resultId?: string
  /** Chart or infographic to draw (display only). */
  view?: ToolView
}

export interface TurnCallbacks {
  /** Assistant text so far in this turn, codes replaced by names. */
  onText?: (displayText: string) => void
  onTool?: (ev: ToolEvent) => void
  /** Exact request body sent to the provider (for the "What was sent" inspector). */
  onRequest?: (body: unknown) => void
  confirmAction?: (toolName: string, displayArgs: Record<string, unknown>) => Promise<boolean>
  confirmPii?: (kinds: PiiKind[]) => Promise<boolean>
}

export type TurnStatus = 'ok' | 'blocked' | 'pii_cancelled' | 'tool_limit' | 'turn_limit' | 'rate_limited' | 'refusal' | 'truncated' | 'stopped' | 'error'

export interface TurnOutcome {
  status: TurnStatus
  /** Final assistant text for display (codes replaced by names). */
  text: string
  error?: string
  waitSeconds?: number
}

export class Orchestrator {
  private history: ChatMessage[] = []
  private turns = 0
  readonly results = new ResultStore()
  private readonly limiter: RateLimiter
  private busy = false

  constructor (private readonly deps: OrchestratorDeps) {
    this.limiter = new RateLimiter(deps.settings.guardrails.requestsPerMinute, deps.now)
  }

  get messages (): readonly ChatMessage[] { return this.history }
  get isBusy (): boolean { return this.busy }

  reset (): void {
    this.history = []
    this.turns = 0
    this.results.clear()
  }

  systemPrompt (): string {
    return buildSystemPrompt(this.deps.settings.systemPrompt, this.deps.promptVars, this.deps.data.catalog(), this.deps.settings.guardrails)
  }

  tools (): ToolDef[] {
    return activeTools(this.deps.settings.guardrails, !!this.deps.map)
  }

  async send (userText: string, cb: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnOutcome> {
    if (this.busy) return { status: 'error', text: '', error: 'busy' }
    this.busy = true
    try {
      return await this.runTurn(userText, cb, signal)
    } finally {
      this.busy = false
    }
  }

  private async runTurn (userText: string, cb: TurnCallbacks, signal?: AbortSignal): Promise<TurnOutcome> {
    const { settings, masker, adapter } = this.deps
    const g = settings.guardrails
    const text = userText.trim()
    if (!text) return { status: 'error', text: '', error: 'empty' }

    if (containsBlockedPhrase(text, g.blockedPhrases)) return { status: 'blocked', text: g.refusalMessage }
    if (g.maxTurns > 0 && this.turns >= g.maxTurns) return { status: 'turn_limit', text: '' }
    if (g.piiCheck) {
      const kinds = detectPii(text)
      if (kinds.length && !(await (cb.confirmPii?.(kinds) ?? Promise.resolve(false)))) return { status: 'pii_cancelled', text: '' }
    }

    // Learn the category values first so that values typed by the user are replaced with codes.
    await this.deps.data.primeCategories()

    // Work on a copy; commit only when the turn completes so the history stays valid.
    const pending: ChatMessage[] = [{ role: 'user', content: masker.maskText(text) }]
    const tools = this.tools()
    const specs = toSpecs(tools)
    const system = this.systemPrompt()
    const ctx: ToolContext = {
      data: this.deps.data,
      masker,
      policy: { minGroupSize: g.minGroupSize, allowExtremes: g.allowExtremes },
      guard: g,
      map: this.deps.map,
      results: this.results,
      signal,
      text: this.deps.vizText
    }

    let shown = ''
    let toolCalls = 0
    let limitHit = false
    const commit = (): void => { this.history.push(...pending); this.turns++ }

    while (true) {
      if (signal?.aborted) return { status: 'stopped', text: masker.unmaskText(shown) }
      const wait = this.limiter.take()
      if (wait > 0) return { status: 'rate_limited', text: masker.unmaskText(shown), waitSeconds: wait }

      const prefix = shown ? shown + '\n\n' : ''
      let stepText = ''
      let res
      try {
        res = await adapter.complete({
          system,
          messages: [...this.history, ...pending],
          tools: specs,
          signal,
          onRequestBody: cb.onRequest,
          onText: (delta) => { stepText += delta; cb.onText?.(masker.unmaskText(prefix + stepText)) }
        })
      } catch (e: any) {
        if (e instanceof LlmError && e.kind === 'aborted') return { status: 'stopped', text: masker.unmaskText(shown) }
        return { status: 'error', text: masker.unmaskText(shown), error: e instanceof LlmError ? e.message : 'The AI provider request failed.' }
      }

      if (res.text) shown = prefix + res.text
      cb.onText?.(masker.unmaskText(shown))
      pending.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls, native: res.native, provider: adapter.provider })

      if (res.stopReason === 'refusal') {
        // The provider declined: drop the partial turn (a declined tool call must not be replayed).
        return { status: 'refusal', text: masker.unmaskText(shown) }
      }
      if (!res.toolCalls.length) {
        commit()
        return { status: res.stopReason === 'max_tokens' ? 'truncated' : 'ok', text: masker.unmaskText(shown) }
      }
      if (res.stopReason === 'max_tokens') {
        // A tool input cut off by the token limit must not be run.
        return { status: 'truncated', text: masker.unmaskText(shown) }
      }
      if (limitHit) {
        // Asked to stop calling tools but it kept going: answer the calls and end the turn.
        pending.push({ role: 'tool_results', results: res.toolCalls.map(c => ({ callId: c.id, name: c.name, content: 'Not run: tool call limit reached.', isError: true })) })
        commit()
        return { status: 'tool_limit', text: masker.unmaskText(shown) }
      }

      const results: ToolResult[] = []
      for (const call of res.toolCalls) {
        if (signal?.aborted) return { status: 'stopped', text: masker.unmaskText(shown) }
        toolCalls++
        if (toolCalls > g.maxToolCallsPerTurn) {
          limitHit = true
          results.push({ callId: call.id, name: call.name, content: 'Tool call limit for this question reached. Answer now with the results you already have.', isError: true })
          continue
        }
        results.push(await this.runTool(call, tools, ctx, cb))
      }
      pending.push({ role: 'tool_results', results })
    }
  }

  private async runTool (call: ToolCall, tools: ToolDef[], ctx: ToolContext, cb: TurnCallbacks): Promise<ToolResult> {
    const { masker, settings } = this.deps
    const displayArgs = masker.unmaskDeep(call.arguments)
    const ev: ToolEvent = { id: call.id, name: call.name, args: displayArgs, status: 'running' }
    const fail = (msg: string, status: ToolEvent['status'] = 'error'): ToolResult => {
      const safe = masker.maskText(msg)
      cb.onTool?.({ ...ev, status, error: masker.unmaskText(safe) })
      return { callId: call.id, name: call.name, content: `Error: ${safe}`, isError: true }
    }
    const def = tools.find(t => t.name === call.name)
    if (!def) return fail(`Unknown or disabled tool "${call.name}".`)
    if (call.parseError) return fail(call.parseError)
    const errors = validateArgs(def.parameters, call.arguments)
    if (errors.length) return fail(`Invalid arguments: ${errors.slice(0, 5).join('; ')}.`)
    if (def.mutatesMap && settings.guardrails.confirmMapActions) {
      const ok = await (cb.confirmAction?.(def.name, displayArgs) ?? Promise.resolve(true))
      if (!ok) return fail('The user declined this map action.', 'declined')
    }
    cb.onTool?.(ev)
    try {
      const out = await withTimeout(def.run(call.arguments as Record<string, any>, ctx), settings.guardrails.toolTimeoutSeconds)
      const resultId = this.results.add(def.name, out.llm, out.data)
      // Final privacy check: any raw category value that slipped into the result is replaced by its code.
      const content = masker.maskText(JSON.stringify({ result_id: resultId, ...out.llm }))
      cb.onTool?.({ ...ev, status: 'done', summary: masker.unmaskText(out.summary), resultId, view: out.view })
      return { callId: call.id, name: call.name, content }
    } catch (e: any) {
      const known = ['ToolFailure', 'TableError', 'StatsError', 'DataError', 'GuardError', 'TimeoutError'].includes(e?.name)
      return fail(known ? e.message : `The tool failed${e?.message ? ': ' + String(e.message).slice(0, 300) : '.'}`)
    }
  }
}

class TimeoutError extends Error {
  constructor (message: string) { super(message); this.name = 'TimeoutError' }
}

async function withTimeout<T> (p: Promise<T>, seconds: number): Promise<T> {
  if (!seconds || seconds <= 0) return await p
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([p, new Promise<T>((_resolve, reject) => { timer = setTimeout(() => reject(new TimeoutError(`The tool took longer than ${seconds} s.`)), seconds * 1000) })])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
