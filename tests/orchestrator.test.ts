import { describe, expect, it } from 'vitest'
import { Orchestrator, type ToolEvent } from '../widgets/ai-assistant/src/core/orchestrator/loop'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '../widgets/ai-assistant/src/core/llm/types'
import { LlmError } from '../widgets/ai-assistant/src/core/llm/types'
import { DataService } from '../widgets/ai-assistant/src/core/data/service'
import { CategoryMasker } from '../widgets/ai-assistant/src/core/privacy/masker'
import { MapController } from '../widgets/ai-assistant/src/core/map/controller'
import { DEFAULT_SETTINGS, type WidgetSettings } from '../widgets/ai-assistant/src/core/settings'
import { FakeView, fakeModules, makeParcels, type FakeLayer } from './fakes'

/** Every raw value that must never reach the provider. */
const SECRETS = /Kampung Baru|Bangsar|Cheras|Sentul|Residential|Commercial|Industrial|8001011\d{5}|012-3456789|OWNER_IC_NO|OWNER_PHONE/i

type Step = (req: LlmRequest, n: number) => LlmResponse

class ScriptedAdapter implements LlmAdapter {
  readonly provider = 'openai-compatible' as const
  sent: string[] = []
  requests: LlmRequest[] = []
  constructor (private readonly steps: Step[]) {}
  async complete (req: LlmRequest): Promise<LlmResponse> {
    const snapshot = { system: req.system, messages: req.messages, tools: req.tools }
    this.sent.push(JSON.stringify(snapshot))
    this.requests.push(JSON.parse(JSON.stringify(snapshot)))
    req.onRequestBody?.(snapshot)
    const step = this.steps[Math.min(this.requests.length - 1, this.steps.length - 1)]
    const res = step(req, this.requests.length - 1)
    if (res.text) req.onText?.(res.text)
    return res
  }
}

const call = (name: string, args: Record<string, unknown>, id = `c_${name}_${Math.random().toString(36).slice(2, 6)}`): ToolCall => ({ id, name, arguments: args })
const tools = (...calls: ToolCall[]): LlmResponse => ({ text: '', toolCalls: calls, stopReason: 'tool_calls' })
const say = (text: string): LlmResponse => ({ text, toolCalls: [], stopReason: 'end' })

/** Last tool result content the model received, parsed. */
function lastResult (req: LlmRequest): any {
  const m = req.messages[req.messages.length - 1]
  if (m.role !== 'tool_results') throw new Error('no tool results')
  return m.results.map(r => (r.content.startsWith('Error:') ? { error: r.content } : JSON.parse(r.content)))
}

function setup (steps: Step[], over: Partial<WidgetSettings['guardrails']> = {}, withMap = true) {
  const settings: WidgetSettings = { ...DEFAULT_SETTINGS, guardrails: { ...DEFAULT_SETTINGS.guardrails, ...over } }
  const layer = makeParcels()
  const masker = new CategoryMasker()
  const data = new DataService([layer], settings.guardrails, masker)
  const view = new FakeView()
  const selections: Array<[unknown, number[]]> = []
  const map = withMap ? new MapController(view, fakeModules, async (l, ids) => { selections.push([l, ids]); return true }) : null
  const adapter = new ScriptedAdapter(steps)
  const orch = new Orchestrator({ adapter, settings, data, masker, map, promptVars: { appTitle: 'Peta KL', date: '2026-12-16' } })
  return { orch, adapter, layer: layer as FakeLayer, masker, view, selections }
}

describe('orchestrator privacy', () => {
  it('never sends records, category values or denied fields to the provider', async () => {
    let districtCode = ''
    const { orch, adapter } = setup([
      () => tools(call('list_layers', {}), call('stats_group', { layer: 'L1', group_by: ['DISTRICT', 'LANDUSE'], aggregates: [{ field: 'VALUE_RM', stat: 'mean' }] })),
      (req) => {
        const [, grouped] = lastResult(req)
        districtCode = grouped.groups[0].DISTRICT
        return tools(
          call('stats_summary', { layer: 'L1' }),
          call('stats_histogram', { layer: 'L1', field: 'AREA_M2' }),
          call('stats_correlation', { layer: 'L1', fields: ['VALUE_RM', 'AREA_M2', 'FLOORS'] }),
          call('stats_regression', { layer: 'L1', dependent: 'VALUE_RM', explanatory: ['AREA_M2'] }),
          call('stats_trend', { layer: 'L1', interval: 'year', value_field: 'VALUE_RM', stat: 'mean', where: `DISTRICT = '${districtCode}'` }),
          call('stats_server', { layer: 'L1', group_by: ['DISTRICT'], statistics: [{ field: 'VALUE_RM', stat: 'avg' }] }),
          call('stats_hotspot', { layer: 'L1' })
        )
      },
      () => say(`${districtCode} has the highest mean value.`)
    ], { maxToolCallsPerTurn: 20 })
    const events: ToolEvent[] = []
    const shown: string[] = []
    const out = await orch.send('Which district in Kampung Baru area has residential parcels worth the most?', { onTool: e => events.push(e), onText: t => shown.push(t) })

    expect(out.status).toBe('ok')
    expect(out.text).toBe('Kampung Baru has the highest mean value.')
    for (const s of adapter.sent) expect(s).not.toMatch(SECRETS)
    // The user's own words were masked too, even before any data was loaded.
    expect((adapter.requests[0].messages[0] as any).content).toMatch(/^Which district in G\d+ area has G\d+ parcels worth the most\?$/)
    const failed = events.filter(e => e.status === 'error')
    expect(failed).toEqual([])
    expect(events.filter(e => e.status === 'done').length).toBe(9)
    // Display text for tool cards has real names.
    expect(events.find(e => e.name === 'stats_trend' && e.status === 'done')!.args.where).toBe("DISTRICT = 'Kampung Baru'")
    // No individual coordinates or object ids were sent.
    for (const s of adapter.sent) expect(s).not.toMatch(/101\.\d{4,}|"OBJECTID"/)
    expect(orch.messages.length).toBe(6)
  })

  it('masks values typed by the user once they are known', async () => {
    const { orch, adapter } = setup([
      () => tools(call('stats_summary', { layer: 'L1', fields: ['DISTRICT'] })),
      () => say('done'),
      () => say('ok')
    ])
    await orch.send('describe districts')
    await orch.send('Tell me about Bangsar and CHERAS')
    const last = adapter.requests[adapter.requests.length - 1]
    const user = last.messages.filter(m => m.role === 'user').pop() as any
    expect(user.content).toMatch(/^Tell me about G\d+ and G\d+$/)
  })

  it('rejects where clauses on denied fields and unknown codes', async () => {
    const { orch, adapter } = setup([
      () => tools(
        call('stats_summary', { layer: 'L1', where: "OWNER_IC_NO = '800101145678'" }),
        call('stats_summary', { layer: 'L1', where: "DISTRICT = 'G77'" }),
        call('stats_summary', { layer: 'L1', fields: ['OWNER_PHONE'] })
      ),
      () => say('Sorry.')
    ])
    const out = await orch.send('x')
    const res = lastResult(adapter.requests[1])
    expect(res[0].error).toMatch(/restricted/)
    expect(res[1].error).toMatch(/Unknown value code/)
    expect(res[2].error).toMatch(/not available/)
    expect(out.status).toBe('ok')
  })
})

describe('orchestrator guardrails', () => {
  it('blocks phrases without calling the provider', async () => {
    const { orch, adapter } = setup([() => say('x')], { blockedPhrases: ['politics'] })
    const out = await orch.send('What about POLITICS?')
    expect(out.status).toBe('blocked')
    expect(out.text).toBe(DEFAULT_SETTINGS.guardrails.refusalMessage)
    expect(adapter.requests.length).toBe(0)
  })

  it('asks before sending personal data', async () => {
    const { orch, adapter } = setup([() => say('x')])
    expect((await orch.send('owner IC 800101-14-5678', { confirmPii: async () => false })).status).toBe('pii_cancelled')
    expect(adapter.requests.length).toBe(0)
    expect((await orch.send('owner IC 800101-14-5678', { confirmPii: async () => true })).status).toBe('ok')
  })

  it('stops at the tool call limit', async () => {
    const { orch } = setup([() => tools(call('list_layers', {}), call('list_layers', {}))], { maxToolCallsPerTurn: 3 })
    const out = await orch.send('loop')
    expect(out.status).toBe('tool_limit')
    // History stays valid: every tool call has a result.
    const calls = orch.messages.flatMap(m => (m.role === 'assistant' ? m.toolCalls.map(c => c.id) : []))
    const results = orch.messages.flatMap(m => (m.role === 'tool_results' ? m.results.map(r => r.callId) : []))
    expect(new Set(results)).toEqual(new Set(calls))
  })

  it('limits requests per minute and turns per conversation', async () => {
    const a = setup([() => say('ok')], { requestsPerMinute: 1 })
    expect((await a.orch.send('one')).status).toBe('ok')
    const limited = await a.orch.send('two')
    expect(limited.status).toBe('rate_limited')
    expect(limited.waitSeconds).toBeGreaterThan(0)
    const b = setup([() => say('ok')], { maxTurns: 1 })
    await b.orch.send('one')
    expect((await b.orch.send('two')).status).toBe('turn_limit')
  })

  it('confirms map actions and only offers enabled tool groups', async () => {
    const { orch, adapter, view } = setup([
      () => tools(call('set_layer_visibility', { layer: 'L1', visible: false })),
      () => say('ok')
    ], { confirmMapActions: true })
    const asked: string[] = []
    await orch.send('hide parcels', { confirmAction: async (name) => { asked.push(name); return false } })
    expect(asked).toEqual(['set_layer_visibility'])
    expect(lastResult(adapter.requests[1])[0].error).toMatch(/declined/)
    expect(view.layerViews.size).toBe(0)

    const s = setup([() => say('x')], { enabledToolGroups: ['statistics'] })
    const names = s.orch.tools().map(t => t.name)
    expect(names).toContain('stats_group')
    expect(names).not.toContain('zoom_to')
    expect(names).not.toContain('list_layers')
    const noMap = setup([() => say('x')], {}, false)
    expect(noMap.orch.tools().some(t => t.needsMap)).toBe(false)
  })

  it('drops an incomplete turn when the provider fails', async () => {
    const { orch } = setup([
      () => tools(call('list_layers', {})),
      () => { throw new LlmError('The provider returned HTTP 500.', 500, 'server') }
    ])
    const out = await orch.send('hello')
    expect(out.status).toBe('error')
    expect(out.error).toMatch(/500/)
    expect(orch.messages.length).toBe(0)
  })

  it('does not run tools from a truncated or refused response', async () => {
    const { orch, layer } = setup([() => ({ text: '', toolCalls: [call('stats_summary', { layer: 'L1' })], stopReason: 'max_tokens' })])
    expect((await orch.send('x')).status).toBe('truncated')
    expect(layer.calls.filter(c => !c.returnDistinctValues).length).toBe(0)
    const r = setup([() => ({ text: '', toolCalls: [], stopReason: 'refusal' })])
    expect((await r.orch.send('x')).status).toBe('refusal')
    expect(r.orch.messages.length).toBe(0)
  })

  it('puts the catalog and safety rules in the system prompt', () => {
    const { orch } = setup([() => say('x')])
    const sys = orch.systemPrompt()
    expect(sys).toContain('Peta KL')
    expect(sys).toContain('codes such as G1')
    expect(sys).toContain('"DISTRICT"')
    expect(sys).not.toMatch(SECRETS)
  })
})

describe('map tools', () => {
  it('filters, highlights, selects, restyles and resets', async () => {
    let code = ''
    const { orch, view, layer, selections, masker } = setup([
      () => tools(call('stats_summary', { layer: 'L1', fields: ['DISTRICT'] })),
      (req) => {
        code = lastResult(req)[0].fields.DISTRICT.top[1].value
        return tools(
          call('filter_layer', { layer: 'L1', where: `DISTRICT = '${code}'` }),
          call('highlight_features', { layer: 'L1', where: 'FLOORS > 8' }),
          call('select_features', { layer: 'L1', where: `DISTRICT = ${code}` }),
          call('set_renderer', { layer: 'L1', style: 'class_breaks', field: 'VALUE_RM', classes: 4, ramp: 'reds' }),
          call('set_renderer', { layer: 'L1', style: 'unique_values', field: 'DISTRICT' }),
          call('set_layer_opacity', { layer: 'L1', opacity: 0.5 }),
          call('zoom_to', { layer: 'L1', where: `DISTRICT = '${code}'` }),
          call('go_to_bookmark', { name: 'city centre' })
        )
      },
      () => tools(call('reset_map', {})),
      () => say('done')
    ], { maxToolCallsPerTurn: 20 })
    const events: ToolEvent[] = []
    let rendererDuring: any
    const out = await orch.send('show it', {
      onTool: e => {
        events.push(e)
        if (e.name === 'set_renderer' && e.status === 'done' && !rendererDuring) rendererDuring = (layer as any).renderer
      }
    })
    expect(out.status).toBe('ok')
    expect(events.filter(e => e.status === 'error')).toEqual([])
    const lv = await view.whenLayerView(layer)
    expect(masker.unmaskText(code)).toBe('Bangsar')
    expect(rendererDuring.type).toBe('class-breaks')
    expect(rendererDuring.classBreakInfos.length).toBe(4)
    expect(selections[0][1].length).toBe(70)
    expect(selections[selections.length - 1][1]).toEqual([]) // cleared on reset
    expect(view.goTos.length).toBe(2)
    // After reset_map everything is back.
    expect(lv.filter).toBeNull()
    expect(layer.opacity).toBe(1)
    expect((layer as any).renderer.cloned).toBe(true)
    expect(lv.removedHighlights).toBeGreaterThan(0)
  })

  it('draws hot spots on the map and counts in the view extent', async () => {
    const { orch, view, adapter } = setup([
      () => tools(call('stats_hotspot', { layer: 'L1', field: 'VALUE_RM' }), call('stats_spatial_summary', { layer: 'L1', area: 'view_extent', field: 'VALUE_RM' })),
      () => say('done')
    ])
    await orch.send('hot spots?')
    const [hot, spatial] = lastResult(adapter.requests[1])
    expect(hot.mode).toBe('value')
    expect(hot.classes.hot99 + hot.classes.hot95 + hot.classes.hot90).toBeGreaterThan(10)
    expect(hot.drawn_on_map).toBe(true)
    expect(view.added.length).toBe(1)
    expect(view.added[0].props.graphics.length).toBe(200)
    expect(spatial.inside).toBeGreaterThan(0)
    expect(spatial.inside).toBeLessThan(spatial.total)
  })
})
