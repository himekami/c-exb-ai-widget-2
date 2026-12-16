import { describe, expect, it } from 'vitest'
import { h, toSvgString } from '../widgets/ai-assistant/src/core/viz/svg'
import { formatNumber, niceTicks } from '../widgets/ai-assistant/src/core/viz/format'
import { resolvePath } from '../widgets/ai-assistant/src/core/viz/infographic'
import { tableFromResult } from '../widgets/ai-assistant/src/core/viz/table'
import { buildChart, type ChartModel } from '../widgets/ai-assistant/src/core/viz/chart'
import { chartTable, renderChart, toCsv, DARK_INK } from '../widgets/ai-assistant/src/core/viz/render'
import type { StoredResult } from '../widgets/ai-assistant/src/core/tools/types'
import { Orchestrator, type ToolEvent } from '../widgets/ai-assistant/src/core/orchestrator/loop'
import type { LlmAdapter, LlmRequest, LlmResponse, ToolCall } from '../widgets/ai-assistant/src/core/llm/types'
import { DataService } from '../widgets/ai-assistant/src/core/data/service'
import { CategoryMasker } from '../widgets/ai-assistant/src/core/privacy/masker'
import { DEFAULT_SETTINGS, type WidgetSettings } from '../widgets/ai-assistant/src/core/settings'
import { makeParcels } from './fakes'

const groupResult: StoredResult = {
  id: 'R1',
  tool: 'stats_group',
  llm: {
    layer: 'L1',
    groups: [
      { ZONE: 'G2', count: 30, mean_AREA: 120.5 },
      { ZONE: 'G1', count: 80, mean_AREA: 99 },
      { ZONE: 'G3', count: 45, mean_AREA: null },
      { ZONE: 'G4', count: 12, mean_AREA: 300 },
      { ZONE: 'G5', count: 9, mean_AREA: 50 },
      { ZONE: 'G6', count: 7, mean_AREA: 51 },
      { ZONE: 'G7', count: 6, mean_AREA: 52 }
    ]
  }
}
const names: Record<string, string> = { G1: 'Kampung Baru', G2: 'Bangsar', G3: 'Cheras', G4: 'Sentul', G5: 'Pudu', G6: 'Ampang', G7: 'Setapak' }
const unmask = (s: string): string => s.replace(/\bG\d+\b/g, c => names[c] ?? c)

describe('svg', () => {
  it('escapes text and attribute values and rejects event handlers', () => {
    const s = toSvgString(h('text', { x: 1, 'data-tip': '"><script>' }, '<b>&'))
    expect(s).toBe('<text x="1" data-tip="&quot;&gt;&lt;script&gt;">&lt;b&gt;&amp;</text>')
    expect(() => toSvgString(h('rect', { onclick: 'x' }))).toThrow()
    expect(() => toSvgString(h('scr ipt', {}))).toThrow()
  })
})

describe('format', () => {
  it('formats numbers and ticks', () => {
    expect(formatNumber(1234)).toBe('1,234')
    expect(formatNumber(25300)).toBe('25.3K')
    expect(formatNumber(null)).toBe('–')
    expect(niceTicks(0, 87)).toEqual([0, 20, 40, 60, 80, 100])
    expect(niceTicks(-3, 7, 5)).toEqual([-4, -2, 0, 2, 4, 6, 8])
  })
})

describe('result paths', () => {
  it('reads values by index, key match and nested keys', () => {
    const r = { groups: groupResult.llm.groups, trend: { slope_per_period: 2.5 } }
    expect(resolvePath(r, 'groups[0].count')).toBe(30)
    expect(resolvePath(r, 'groups[ZONE=G4].mean_AREA')).toBe(300)
    expect(resolvePath(r, "groups[zone='G1'].COUNT")).toBe(80)
    expect(resolvePath(r, 'trend.slope_per_period')).toBe(2.5)
  })
  it('explains bad paths', () => {
    const r = { trend: { slope: 1 }, groups: [] }
    expect(() => resolvePath(r, 'trend.nope')).toThrow(/Available: slope/)
    expect(() => resolvePath(r, 'trend')).toThrow(/not a value/)
    expect(() => resolvePath(r, 'groups[2].count')).toThrow(/past the end/)
    expect(() => resolvePath(r, 'groups[ZONE=G9].count')).toThrow(/suppressed/)
  })
})

describe('charts from results', () => {
  it('builds a sorted bar chart with real names and reports bad columns', () => {
    const t = tableFromResult(groupResult)
    expect(t.labelKeys).toEqual(['ZONE'])
    const m = buildChart({ result_id: 'R1', type: 'bar', values: ['count'], top_n: 3 }, t, unmask)
    expect(m.categories).toEqual(['Kampung Baru', 'Cheras', 'Bangsar'])
    expect(m.series[0].values).toEqual([80, 45, 30])
    expect(m.notes[0]).toMatch(/3 of 7/)
    expect(() => buildChart({ result_id: 'R1', type: 'bar', values: ['sum_X'] }, t)).toThrow(/count, mean_AREA/)
    expect(() => buildChart({ result_id: 'R1', type: 'share', values: ['count', 'mean_AREA'] }, t)).toThrow(/one value column/)
  })

  it('folds small parts of a share chart into Other', () => {
    const m = buildChart({ result_id: 'R1', type: 'share', values: ['count'] }, tableFromResult(groupResult), unmask)
    expect(m.categories).toHaveLength(6)
    expect(m.categories[5]).toBe('Other')
    expect(m.otherLast).toBe(true)
    expect(m.series[0].values[5]).toBe(13) // 7 + 6
    expect(m.series[0].values.reduce((a, b) => (a ?? 0) + (b ?? 0), 0)).toBe(189)
  })

  it('charts histograms, trends, hot spots and scatter samples', () => {
    const hist = tableFromResult({ id: 'R2', tool: 'stats_histogram', llm: { bins: [{ from: null, to: 10, count: 6 }, { from: 10, to: 20, count: null }, { from: 20, to: null, count: 9 }] } })
    expect(hist.rows.map(r => r.bin)).toEqual(['< 10', '10–20', '≥ 20'])
    const long = Array.from({ length: 80 }, (_, i) => ({ period: `p${i}`, n: i, value: i }))
    const tr = tableFromResult({ id: 'R3', tool: 'stats_trend', llm: { stat: 'count', series_note: 'long' }, data: { series: long } })
    expect(tr.rows).toHaveLength(80)
    expect(buildChart({ result_id: 'R3', type: 'line' }, tr).series[0].values).toHaveLength(80)
    const hs = tableFromResult({ id: 'R4', tool: 'stats_hotspot', llm: { classes: { hot99: 3, ns: 20, cold95: 2 }, units: 'grid cells' } })
    expect(hs.rows.map(r => r.class)).toEqual(['Hot spot 99%', 'Not significant', 'Cold spot 95%'])
    const sc = { id: 'R5', tool: 'stats_regression', llm: { coefficients: [] }, data: { sample: { fields: ['Y', 'X'], rows: [[1, 1], [2, 2], [3, 3.1], [4, 4]], total: 4 } } }
    const m = buildChart({ result_id: 'R5', type: 'scatter' }, tableFromResult(sc))
    expect(m.xLabel).toBe('X')
    expect(m.yLabel).toBe('Y')
    expect(m.fit!.r).toBeGreaterThan(0.99)
  })

  it('uses the given wording', () => {
    const tx = (id: string, v?: Record<string, string | number>): string => (id === 'vizOther' ? 'Lain-lain' : id === 'vizRowsShown' ? `${String(v?.shown)} daripada ${String(v?.total)}` : id)
    const t = tableFromResult(groupResult, { text: tx })
    expect(buildChart({ result_id: 'R1', type: 'share' }, t, unmask, tx).categories[5]).toBe('Lain-lain')
    expect(buildChart({ result_id: 'R1', type: 'bar', top_n: 2 }, t, unmask, tx).notes[0]).toBe('2 daripada 7')
  })
})

describe('chart rendering', () => {
  const t = tableFromResult(groupResult)
  const types: Array<ChartModel['type']> = ['bar', 'column', 'line', 'share']
  for (const type of types) {
    it(`renders a ${type} chart`, () => {
      const m = buildChart({ result_id: 'R1', type, values: ['count'] }, t, unmask)
      const { svg, height } = renderChart(m)
      const s = toSvgString(svg)
      expect(s.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
      expect(s).not.toMatch(/NaN|undefined|Infinity/)
      expect(s).toContain('Kampung Baru')
      expect((s.match(/data-tip=/g) ?? []).length).toBe(m.categories.length)
      expect(height).toBeGreaterThan(80)
    })
  }

  it('caps column width, adds a legend only for two or more series, and works in dark ink', () => {
    const one = buildChart({ result_id: 'R1', type: 'column', values: ['count'] }, t, unmask)
    const widths = [...toSvgString(renderChart(one).svg).matchAll(/<path d="M([\d.]+),[\d.]+V[\d.]+Q[\d.]+,[\d.]+ [\d.]+,[\d.]+H([\d.]+)/g)].map(m => Number(m[2]) - Number(m[1]))
    expect(widths.length).toBe(7)
    expect(Math.max(...widths)).toBeLessThanOrEqual(24)
    const two = buildChart({ result_id: 'R1', type: 'column', values: ['count', 'mean_AREA'] }, t, unmask)
    const s2 = toSvgString(renderChart(two, DARK_INK).svg)
    expect(s2).toContain('mean of AREA')
    expect(s2).toContain(DARK_INK.surface)
    expect(toSvgString(renderChart(one).svg)).not.toContain('<rect x="12" y="') // no legend swatch for one series
  })

  it('renders negative values and scatter plots without NaN', () => {
    const neg = { id: 'R9', tool: 'stats_regression', llm: { coefficients: [{ term: 'A', estimate: -2, t: -3.2, p: 0.01 }, { term: 'B', estimate: 1, t: 2.1, p: 0.04 }] } }
    for (const type of ['bar', 'column'] as const) {
      expect(toSvgString(renderChart(buildChart({ result_id: 'R9', type }, tableFromResult(neg))).svg)).not.toMatch(/NaN/)
    }
    const pts = Array.from({ length: 400 }, (_, i) => [i % 37, (i * 7) % 53])
    const sc = { id: 'R5', tool: 'stats_correlation', llm: { pairs: [] }, data: { sample: { fields: ['A', 'B'], rows: pts, total: 5000 } } }
    const m = buildChart({ result_id: 'R5', type: 'scatter' }, tableFromResult(sc))
    expect(m.notes[0]).toMatch(/400 of 5000/)
    const s = toSvgString(renderChart(m).svg)
    expect((s.match(/<circle/g) ?? []).length).toBe(400)
    expect(s).not.toMatch(/NaN/)
  })

  it('builds the table view and safe CSV', () => {
    const m = buildChart({ result_id: 'R1', type: 'bar', values: ['count', 'mean_AREA'] }, t, unmask)
    const tb = chartTable(m)
    expect(tb.headers).toEqual(['ZONE', 'count', 'mean of AREA'])
    expect(tb.rows[0]).toEqual(['Kampung Baru', '80', '99'])
    expect(toCsv(['a', 'b'], [['=cmd()', 1], ['x,"y"', null]])).toBe('a,b\r\n\'=cmd(),1\r\n"x,""y""",')
  })
})

// ---------------------------------------------------------------- end to end

const SECRETS = /Kampung Baru|Bangsar|Cheras|Sentul|Residential|Commercial|Industrial|OWNER_IC_NO|OWNER_PHONE/i

class Scripted implements LlmAdapter {
  readonly provider = 'openai-compatible' as const
  sent: string[] = []
  last?: LlmRequest
  private n = 0
  constructor (private readonly steps: Array<(req: LlmRequest) => LlmResponse>) {}
  async complete (req: LlmRequest): Promise<LlmResponse> {
    this.sent.push(JSON.stringify({ system: req.system, messages: req.messages, tools: req.tools }))
    this.last = req
    return this.steps[Math.min(this.n++, this.steps.length - 1)](req)
  }
}

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ id: `c${Math.random().toString(36).slice(2, 8)}`, name, arguments: args })
const tools = (...c: ToolCall[]): LlmResponse => ({ text: '', toolCalls: c, stopReason: 'tool_calls' })
const say = (text: string): LlmResponse => ({ text, toolCalls: [], stopReason: 'end' })
function results (req: LlmRequest): any[] {
  const m = req.messages[req.messages.length - 1]
  if (m.role !== 'tool_results') throw new Error('no tool results')
  return m.results.map(r => (r.content.startsWith('Error:') ? { error: r.content } : JSON.parse(r.content)))
}

function setup (steps: Array<(req: LlmRequest) => LlmResponse>, groups = DEFAULT_SETTINGS.guardrails.enabledToolGroups) {
  const settings: WidgetSettings = { ...DEFAULT_SETTINGS, guardrails: { ...DEFAULT_SETTINGS.guardrails, enabledToolGroups: groups, maxToolCallsPerTurn: 20 } }
  const masker = new CategoryMasker()
  const data = new DataService([makeParcels()], settings.guardrails, masker)
  const adapter = new Scripted(steps)
  const orch = new Orchestrator({ adapter, settings, data, masker, map: null, promptVars: { appTitle: 'Peta', date: '2026-12-16' } })
  return { orch, adapter }
}

describe('infographic tools end to end', () => {
  it('draws charts and infographics with real names while the provider only sees codes', async () => {
    let groupId = ''; let corrId = ''; let code = ''
    const { orch, adapter } = setup([
      () => tools(call('stats_group', { layer: 'L1', group_by: ['DISTRICT'], aggregates: [{ field: 'VALUE_RM', stat: 'mean' }] }), call('stats_correlation', { layer: 'L1', fields: ['VALUE_RM', 'AREA_M2'] })),
      (req) => {
        const [g, c] = results(req)
        groupId = g.result_id; corrId = c.result_id; code = g.groups[0].DISTRICT
        return tools(
          call('make_chart', { result_id: groupId, type: 'bar', values: ['mean_VALUE_RM'], title: `Mean value, ${code} first` }),
          call('make_chart', { result_id: corrId, type: 'scatter', x: 'AREA_M2', y: 'VALUE_RM' }),
          call('make_infographic', {
            title: 'Parcels',
            kpis: [{ label: `Parcels in ${code}`, result_id: groupId, value_path: `groups[DISTRICT=${code}].count`, format: 'integer' }, { label: 'Largest district', result_id: groupId, value_path: 'groups[0].DISTRICT' }],
            charts: [{ result_id: groupId, type: 'share', values: ['count'] }],
            narrative: `${code} dominates.`
          }),
          call('make_chart', { result_id: 'R99', type: 'bar' }),
          call('make_chart', { result_id: groupId, type: 'bar', values: ['sum_AREA_M2'] })
        )
      },
      () => say('Done.')
    ])
    const events: ToolEvent[] = []
    const out = await orch.send('Chart parcel values by district', { onTool: e => events.push(e) })
    expect(out.status).toBe('ok')
    const done = events.filter(e => e.status === 'done' && e.view)
    expect(done).toHaveLength(3)
    const bar = done[0].view!
    expect(bar.kind).toBe('chart')
    if (bar.kind === 'chart') {
      expect(bar.chart.categories).toContain('Kampung Baru')
      expect(bar.chart.title).toMatch(/Kampung Baru first/)
    }
    const sc = done[1].view!
    if (sc.kind === 'chart') expect(sc.chart.points!.length).toBeGreaterThan(100)
    const iv = done[2].view!
    expect(iv.kind).toBe('infographic')
    if (iv.kind === 'infographic') {
      const info = iv.info
      expect(info.kpis[0]).toMatchObject({ label: 'Parcels in Kampung Baru', value: 80 })
      expect(info.kpis[1].value).toBe('Kampung Baru')
      expect(info.narrative).toBe('Kampung Baru dominates.')
      expect(info.sources).toEqual(['Parcels'])
      expect(info.charts[0].type).toBe('share')
    }
    const replies = results(adapter.last!)
    expect(replies[0]).toMatchObject({ drawn: 'bar' })
    expect(JSON.stringify(replies[1])).not.toMatch(/points|\[\d+(\.\d+)?,\d/)
    expect(replies[3].error).toMatch(/Unknown result_id/)
    expect(replies[4].error).toMatch(/mean_VALUE_RM/)
    for (const s of adapter.sent) expect(s).not.toMatch(SECRETS)
  })

  it('offers the chart tools only when the infographics group is enabled', async () => {
    const { orch } = setup([() => say('hi')], ['discovery', 'statistics'])
    expect(orch.tools().map(t => t.name)).not.toContain('make_chart')
    const { orch: o2 } = setup([() => say('hi')])
    expect(o2.tools().map(t => t.name)).toEqual(expect.arrayContaining(['make_chart', 'make_infographic']))
    expect(o2.systemPrompt()).toMatch(/make_chart/)
  })

  it('keeps long trend series local', async () => {
    let id = ''
    const { orch, adapter } = setup([
      () => tools(call('stats_trend', { layer: 'L1', interval: 'month', date_field: 'BUILT' })),
      (req) => { id = results(req)[0].result_id; return tools(call('make_chart', { result_id: id, type: 'line' })) },
      () => say('ok')
    ])
    const events: ToolEvent[] = []
    await orch.send('trend', { onTool: e => events.push(e) })
    const trendReply = JSON.parse(adapter.sent[1]).messages.at(-1).results[0].content
    expect(trendReply).not.toContain('full_series')
    const view = events.find(e => e.name === 'make_chart' && e.status === 'done')!.view!
    if (view.kind === 'chart') {
      const periods = JSON.parse(trendReply).periods as number
      expect(view.chart.categories).toHaveLength(Math.min(400, periods))
    }
  })
})
