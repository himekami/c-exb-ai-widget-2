/**
 * Turns a stored tool result into a table that charts can be drawn from.
 * Tables hold the same aggregates the LLM saw (category values still as codes);
 * the chart builder turns codes back into names for display.
 * Scatter samples and long trend series are local-only (StoredResult.data).
 */
import type { StoredResult } from '../tools/types'
import { type VizText, defaultVizText } from './text'

export interface Column { key: string, numeric: boolean }

export interface ResultTable {
  tool: string
  layer?: string
  /** Columns that name the rows (joined for the category label). */
  labelKeys: string[]
  columns: Column[]
  rows: Array<Record<string, unknown>>
  /** Numeric columns charted when the LLM does not name any. */
  defaultValues: string[]
  /** Rows have a natural order (time, bins, classes) and are not re-sorted by default. */
  ordered: boolean
  /** Local-only numeric sample for scatter plots. */
  sample?: ScatterSample
}

export interface ScatterSample { fields: string[], rows: number[][], total: number }

export class TableError extends Error {
  constructor (message: string) { super(message); this.name = 'ToolFailure' }
}

const HOT_ORDER = ['hot99', 'hot95', 'hot90', 'ns', 'cold90', 'cold95', 'cold99']
const HOT_IDS: Record<string, string> = { hot99: 'vizHot99', hot95: 'vizHot95', hot90: 'vizHot90', ns: 'vizNs', cold90: 'vizCold90', cold95: 'vizCold95', cold99: 'vizCold99' }

export function tableFromResult (res: StoredResult, opts: { field?: string, text?: VizText } = {}): ResultTable {
  const tx = opts.text ?? defaultVizText
  const llm = res.llm
  const data = (res.data ?? {}) as Record<string, any>
  const layer = typeof llm.layer === 'string' ? llm.layer : undefined
  const base = { tool: res.tool, layer, sample: data.sample as ScatterSample | undefined }
  switch (res.tool) {
    case 'stats_group':
    case 'stats_server': {
      const groups = (llm.groups ?? []) as Array<Record<string, unknown>>
      if (!groups.length) throw new TableError(`${res.id} has no groups to chart (all may be suppressed).`)
      const cols = columnsOf(groups)
      // Group keys come before "count" in each row; aggregates follow it.
      const ci = cols.findIndex(c => c.key === 'count')
      const labelKeys = cols.slice(0, Math.max(0, ci)).map(c => c.key)
      const numeric = cols.slice(ci + 1).filter(c => c.numeric).map(c => c.key)
      const columns = cols.map(c => (labelKeys.includes(c.key) ? { key: c.key, numeric: false } : c))
      return { ...base, labelKeys, columns, rows: groups, defaultValues: numeric.length ? numeric.slice(0, 1) : ['count'], ordered: false }
    }
    case 'stats_histogram': {
      const bins = (llm.bins ?? []) as Array<{ from: number | null, to: number | null, count: number | null }>
      const rows = bins.map(b => ({ bin: binLabel(b.from, b.to), count: b.count }))
      return { ...base, labelKeys: ['bin'], columns: [{ key: 'bin', numeric: false }, { key: 'count', numeric: true }], rows, defaultValues: ['count'], ordered: true }
    }
    case 'stats_trend': {
      const series = (data.series ?? llm.series ?? []) as Array<{ period: string, n: number, value: number | null }>
      if (!series.length) throw new TableError(`${res.id} has no series.`)
      const valueKey = llm.stat === 'count' ? 'count' : `${String(llm.stat)}_${String(llm.value_field ?? 'value')}`
      const rec = tx('vizRecords')
      const rows = series.map(s => ({ period: s.period, [valueKey]: s.value, [rec]: s.n }))
      return { ...base, labelKeys: ['period'], columns: [{ key: 'period', numeric: false }, { key: valueKey, numeric: true }, { key: rec, numeric: true }], rows, defaultValues: [valueKey], ordered: true }
    }
    case 'stats_correlation': {
      const pairs = ((llm.pairs ?? []) as Array<Record<string, unknown>>).filter(p => typeof p.r === 'number')
      const rows = pairs.map(p => ({ pair: `${String(p.a)} × ${String(p.b)}`, r: p.r, p: p.p, n: p.n }))
      return { ...base, labelKeys: ['pair'], columns: [{ key: 'pair', numeric: false }, { key: 'r', numeric: true }, { key: 'p', numeric: true }, { key: 'n', numeric: true }], rows, defaultValues: ['r'], ordered: false }
    }
    case 'stats_regression': {
      const coefs = ((llm.coefficients ?? []) as Array<Record<string, unknown>>).filter(c => c.term !== '(intercept)')
      const rows = coefs.map(c => ({ term: c.term, estimate: c.estimate, t: c.t, p: c.p }))
      return { ...base, labelKeys: ['term'], columns: [{ key: 'term', numeric: false }, { key: 'estimate', numeric: true }, { key: 't', numeric: true }, { key: 'p', numeric: true }], rows, defaultValues: ['t'], ordered: false }
    }
    case 'stats_hotspot': {
      const classes = (llm.classes ?? {}) as Record<string, number>
      const rows = HOT_ORDER.filter(k => k in classes).map(k => ({ class: tx(HOT_IDS[k]), [String(llm.units ?? 'count')]: classes[k] }))
      const key = String(llm.units ?? 'count')
      return { ...base, labelKeys: ['class'], columns: [{ key: 'class', numeric: false }, { key, numeric: true }], rows, defaultValues: [key], ordered: true }
    }
    case 'stats_spatial_summary': {
      const inside = Number(llm.inside ?? 0); const total = Number(llm.total ?? 0)
      const rows = [{ area: tx('vizInside'), count: inside }, { area: tx('vizOutside'), count: Math.max(0, total - inside) }]
      return { ...base, labelKeys: ['area'], columns: [{ key: 'area', numeric: false }, { key: 'count', numeric: true }], rows, defaultValues: ['count'], ordered: true }
    }
    case 'stats_summary': {
      const fields = (llm.fields ?? {}) as Record<string, Record<string, unknown>>
      const cats = Object.entries(fields).filter(([, f]) => f.kind === 'category' && Array.isArray(f.top))
      const wanted = opts.field ? cats.find(([k]) => k.toLowerCase() === opts.field!.toLowerCase()) : cats[0]
      if (wanted) {
        const [name, f] = wanted
        const rows = (f.top as Array<{ value: unknown, count: number }>).map(t => ({ [name]: t.value, count: t.count }))
        return { ...base, labelKeys: [name], columns: [{ key: name, numeric: false }, { key: 'count', numeric: true }], rows, defaultValues: ['count'], ordered: false }
      }
      const nums = Object.entries(fields).filter(([, f]) => f.kind === 'numeric' && !f.suppressed)
      if (!nums.length) throw new TableError(`${res.id} has nothing to chart.`)
      const keys = ['mean', 'median', 'std', 'q1', 'q3', 'sum']
      const rows = nums.map(([name, f]) => ({ field: name, ...Object.fromEntries(keys.map(k => [k, f[k] ?? null])) }))
      return { ...base, labelKeys: ['field'], columns: [{ key: 'field', numeric: false }, ...keys.map(k => ({ key: k, numeric: true }))], rows, defaultValues: ['mean'], ordered: false }
    }
    default:
      throw new TableError(`Results of ${res.tool} cannot be charted. Chart a statistics result instead.`)
  }
}

function columnsOf (rows: Array<Record<string, unknown>>): Column[] {
  const keys: string[] = []
  for (const r of rows) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k)
  return keys.map(k => ({ key: k, numeric: rows.every(r => r[k] === null || r[k] === undefined || typeof r[k] === 'number') && rows.some(r => typeof r[k] === 'number') }))
}

function binLabel (from: number | null, to: number | null): string {
  const f = (v: number): string => String(Number(v.toPrecision(4)))
  if (from === null && to !== null) return `< ${f(to)}`
  if (to === null && from !== null) return `≥ ${f(from)}`
  if (from === null || to === null) return 'all'
  return `${f(from)}–${f(to)}`
}

/** Deterministic sample of complete numeric rows for scatter plots (local only). */
export function scatterSample (rows: Array<Record<string, unknown>>, fields: string[], max = 2000): ScatterSample {
  const complete: number[][] = []
  for (const r of rows) {
    const vals = fields.map(f => r[f])
    if (vals.every(v => typeof v === 'number' && Number.isFinite(v))) complete.push(vals as number[])
  }
  if (complete.length <= max) return { fields, rows: complete, total: complete.length }
  const step = complete.length / max
  const out: number[][] = []
  for (let i = 0; i < max; i++) out.push(complete[Math.floor(i * step)])
  return { fields, rows: out, total: complete.length }
}
