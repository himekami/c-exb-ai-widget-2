/**
 * Infographic tools. The LLM refers to earlier results by id; the widget reads the
 * numbers from its own store, so charts never depend on figures typed by the LLM.
 * Nothing new is sent to the LLM: the reply only confirms what was drawn.
 */
import { type ToolContext, type ToolDef, ToolFailure } from './types'
import type { JsonSchema } from '../llm/types'
import { CHART_TYPES, buildChart, type ChartModel, type ChartSpec } from '../viz/chart'
import { tableFromResult } from '../viz/table'
import { resolvePath, type InfographicModel, type KpiModel, type KpiSpec } from '../viz/infographic'
import { defaultVizText } from '../viz/text'

const CHART_PROPS: Record<string, JsonSchema> = {
  result_id: { type: 'string', description: 'result_id of an earlier statistics tool result, e.g. "R3".' },
  type: { type: 'string', enum: CHART_TYPES, description: 'bar (horizontal, best for many or long category names), column, line (over time), share (parts of a whole as a segmented bar; use instead of pie or donut), histogram (stats_histogram bins), scatter (stats_correlation or stats_regression results).' },
  values: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'Numeric columns to plot, e.g. ["count"] or ["mean_AREA"]. Default: the main value of the result. One column for share and histogram.' },
  field: { type: 'string', description: 'stats_summary results only: which category field to chart.' },
  x: { type: 'string', description: 'Scatter only: field on the x axis.' },
  y: { type: 'string', description: 'Scatter only: field on the y axis.' },
  title: { type: 'string', maxLength: 120 },
  subtitle: { type: 'string', maxLength: 160 },
  sort: { type: 'string', enum: ['none', 'asc', 'desc'] },
  top_n: { type: 'integer', minimum: 1, maximum: 30 }
}

const CHART_SCHEMA: JsonSchema = { type: 'object', properties: CHART_PROPS, required: ['result_id', 'type'] }

function chartFrom (spec: ChartSpec, ctx: ToolContext): { model: ChartModel, layer?: string } {
  const res = ctx.results.get(String(spec.result_id ?? ''))
  if (!res) throw new ToolFailure(`Unknown result_id "${String(spec.result_id)}". Use the result_id returned by an earlier statistics tool.`)
  const tx = ctx.text ?? defaultVizText
  const table = tableFromResult(res, { field: spec.field, text: tx })
  return { model: buildChart(spec, table, s => ctx.masker.unmaskText(s), tx), layer: table.layer }
}

function layerTitle (ctx: ToolContext, id?: string): string | undefined {
  if (!id) return undefined
  try { return ctx.data.getLayer(id).title } catch { return undefined }
}

export const infographicTools: ToolDef[] = [
  {
    name: 'make_chart',
    group: 'infographics',
    description: 'Draw a chart in the chat from an earlier statistics result. Run the statistics tool first, then pass its result_id. The widget fills in the numbers and shows real category names; you only choose the chart.',
    parameters: CHART_SCHEMA,
    async run (args, ctx) {
      const { model } = chartFrom(args as ChartSpec, ctx)
      const count = model.type === 'scatter' ? model.points?.length ?? 0 : model.categories.length
      return {
        llm: { drawn: model.type, items: count, series: model.series.length || undefined, notes: model.notes.length ? model.notes : undefined },
        summary: `${args.title ? String(args.title) : model.type} (${model.type})`,
        view: { kind: 'chart', chart: model }
      }
    }
  },
  {
    name: 'make_infographic',
    group: 'infographics',
    description: 'Build an infographic card: a title, up to 6 key figures (each read from an earlier result by path), up to 4 charts and a short narrative. Paths address the result JSON, e.g. "inside", "trend.change_first_to_last_pct", "groups[0].count" or "groups[ZONE=G3].mean_AREA".',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 120 },
        subtitle: { type: 'string', maxLength: 200 },
        kpis: {
          type: 'array',
          maxItems: 6,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', maxLength: 60 },
              result_id: { type: 'string' },
              value_path: { type: 'string', maxLength: 200 },
              format: { type: 'string', enum: ['number', 'percent', 'integer'] },
              unit: { type: 'string', maxLength: 20 },
              delta_path: { type: 'string', maxLength: 200, description: 'Optional path to a signed change, shown under the value.' },
              delta_label: { type: 'string', maxLength: 40 }
            },
            required: ['label', 'result_id', 'value_path']
          }
        },
        charts: { type: 'array', maxItems: 4, items: CHART_SCHEMA },
        narrative: { type: 'string', maxLength: 2000, description: 'A few sentences or bullet points (Markdown) explaining the figures. Use value codes as usual.' }
      },
      required: ['title']
    },
    async run (args, ctx) {
      const kpiSpecs = (args.kpis ?? []) as KpiSpec[]
      const chartSpecs = (args.charts ?? []) as ChartSpec[]
      if (!kpiSpecs.length && !chartSpecs.length) throw new ToolFailure('Give at least one KPI or chart.')
      const un = (s: string): string => ctx.masker.unmaskText(s)
      const layers = new Set<string>()
      const kpis: KpiModel[] = kpiSpecs.map((k, i) => {
        const res = ctx.results.get(k.result_id)
        if (!res) throw new ToolFailure(`kpis[${i}]: unknown result_id "${k.result_id}".`)
        if (typeof res.llm.layer === 'string') layers.add(res.llm.layer)
        const raw = prefixed(`kpis[${i}]`, () => resolvePath(res.llm, k.value_path))
        const value = typeof raw === 'number' ? raw : raw === null || raw === undefined ? null : un(String(raw))
        let delta: KpiModel['delta']
        if (k.delta_path) {
          const d = prefixed(`kpis[${i}]`, () => resolvePath(res.llm, k.delta_path!))
          if (typeof d !== 'number') throw new ToolFailure(`kpis[${i}]: delta_path must point to a number.`)
          delta = { value: d, label: k.delta_label ? un(k.delta_label) : undefined }
        }
        return { label: un(k.label), value, format: k.format ?? 'number', unit: k.unit ? un(k.unit) : undefined, delta }
      })
      const charts = chartSpecs.map((c, i) => prefixed(`charts[${i}]`, () => {
        const { model, layer } = chartFrom(c, ctx)
        if (layer) layers.add(layer)
        return model
      }))
      const sources = [...layers].map(id => layerTitle(ctx, id)).filter((s): s is string => !!s)
      const info: InfographicModel = {
        title: un(String(args.title)),
        subtitle: args.subtitle ? un(String(args.subtitle)) : undefined,
        kpis,
        charts,
        narrative: args.narrative ? un(String(args.narrative)) : '',
        sources,
        notes: [(ctx.text ?? defaultVizText)('vizSmallGroups', { k: ctx.policy.minGroupSize })]
      }
      return {
        llm: { drawn: 'infographic', kpis: kpis.length, charts: charts.length },
        summary: `Infographic: ${String(args.title)}`,
        view: { kind: 'infographic', info }
      }
    }
  }
]

function prefixed<T> (where: string, fn: () => T): T {
  try { return fn() } catch (e: any) {
    if (e instanceof ToolFailure || e?.name === 'ToolFailure') throw new ToolFailure(`${where}: ${String(e.message)}`)
    throw e
  }
}
