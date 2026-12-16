/**
 * Chart specs (what the LLM asks for) -> chart models (what the widget draws).
 * The LLM names a result and columns; every number comes from the local result.
 */
import { type ResultTable, TableError } from './table'
import { type VizText, defaultVizText } from './text'

export type ChartType = 'bar' | 'column' | 'line' | 'share' | 'histogram' | 'scatter'
export const CHART_TYPES: ChartType[] = ['bar', 'column', 'line', 'share', 'histogram', 'scatter']

export interface ChartSpec {
  result_id: string
  type: ChartType
  values?: string[]
  field?: string
  x?: string
  y?: string
  title?: string
  subtitle?: string
  sort?: 'none' | 'asc' | 'desc'
  top_n?: number
}

export interface Series { name: string, values: Array<number | null> }

export interface ChartModel {
  type: ChartType
  title: string
  subtitle?: string
  categories: string[]
  series: Series[]
  /** Axis title for the value axis (single series) or the scatter axes. */
  valueLabel?: string
  categoryLabel?: string
  points?: Array<[number, number]>
  xLabel?: string
  yLabel?: string
  fit?: { slope: number, intercept: number, r: number, n: number }
  /** share: the last part is the folded "Other" part (drawn in neutral gray). */
  otherLast?: boolean
  notes: string[]
}

export const MAX_SERIES = 4
export const MAX_SHARE_PARTS = 6
const MAX_ROWS: Record<ChartType, number> = { bar: 30, column: 30, histogram: 30, line: 400, share: 50, scatter: 0 }

export function buildChart (spec: ChartSpec, table: ResultTable, label: (s: string) => string = s => s, tx: VizText = defaultVizText): ChartModel {
  const type = spec.type
  if (!CHART_TYPES.includes(type)) throw new TableError(`Unknown chart type "${String(type)}". Use one of ${CHART_TYPES.join(', ')}.`)
  const title = label(spec.title?.trim() || defaultTitle(table, tx))
  const subtitle = spec.subtitle?.trim() ? label(spec.subtitle.trim()) : undefined
  if (type === 'scatter') return scatter(spec, table, title, subtitle, label, tx)

  const numericKeys = table.columns.filter(c => c.numeric).map(c => c.key)
  // Shares of a mean or a median are meaningless: a share chart defaults to the count.
  const defaults = type === 'share' && numericKeys.includes('count') ? ['count'] : table.defaultValues
  const valueKeys = (spec.values?.length ? spec.values : defaults).map(v => {
    const k = numericKeys.find(n => n.toLowerCase() === v.toLowerCase())
    if (!k) throw new TableError(`"${v}" is not a numeric column of ${table.tool} results. Numeric columns: ${numericKeys.join(', ') || 'none'}.`)
    return k
  })
  const single = type === 'share' || type === 'histogram'
  if (single && valueKeys.length > 1) throw new TableError(`A ${type} chart shows one value column; got ${valueKeys.length}.`)
  if (valueKeys.length > MAX_SERIES) throw new TableError(`At most ${MAX_SERIES} value columns per chart; split into several charts.`)

  const notes: string[] = []
  let rows = table.rows.slice()
  const sortDefault = table.ordered || type === 'line' || type === 'histogram' ? 'none' : 'desc'
  const sort = spec.sort ?? sortDefault
  if (sort !== 'none') {
    const k = valueKeys[0]; const dir = sort === 'asc' ? 1 : -1
    rows.sort((a, b) => dir * (num(a[k], dir) - num(b[k], dir)))
  }
  if (type === 'line' && rows.length < 2) throw new TableError('A line chart needs at least two points.')

  if (type === 'share') return share(rows, valueKeys[0], table, title, subtitle, label, notes, tx)

  const limit = Math.min(spec.top_n ?? MAX_ROWS[type], MAX_ROWS[type])
  if (rows.length > limit) {
    notes.push(tx('vizRowsShown', { shown: limit, total: rows.length }))
    rows = rows.slice(0, limit)
  }
  const series = valueKeys.map(k => ({ name: label(seriesName(k, tx)), values: rows.map(r => (typeof r[k] === 'number' ? r[k] as number : null)) }))
  if (series.some(s => s.values.some(v => v === null))) notes.push(tx('vizMissing'))
  return {
    type,
    title,
    subtitle,
    categories: rows.map(r => label(rowLabel(r, table.labelKeys))),
    series,
    valueLabel: series.length === 1 ? series[0].name : undefined,
    categoryLabel: table.labelKeys.map(label).join(' · '),
    notes
  }
}

function share (rows: Array<Record<string, unknown>>, key: string, table: ResultTable, title: string, subtitle: string | undefined, label: (s: string) => string, notes: string[], tx: VizText): ChartModel {
  const parts = rows.map(r => ({ name: label(rowLabel(r, table.labelKeys)), v: typeof r[key] === 'number' ? r[key] as number : null }))
    .filter(p => p.v !== null && p.v > 0) as Array<{ name: string, v: number }>
  if (rows.some(r => typeof r[key] === 'number' && (r[key] as number) < 0)) throw new TableError('A share chart needs values of zero or more.')
  if (!parts.length) throw new TableError('Nothing to show: every value is empty or zero.')
  parts.sort((a, b) => b.v - a.v)
  let shown = parts
  if (parts.length > MAX_SHARE_PARTS) {
    const rest = parts.slice(MAX_SHARE_PARTS - 1)
    shown = [...parts.slice(0, MAX_SHARE_PARTS - 1), { name: tx('vizOther'), v: rest.reduce((a, p) => a + p.v, 0) }]
    notes.push(tx('vizOtherNote', { count: rest.length }))
  }
  if (table.tool === 'stats_group' || table.tool === 'stats_server') notes.push(tx('vizShareOfShown'))
  const name = label(seriesName(key, tx))
  return { type: 'share', title, subtitle, categories: shown.map(p => p.name), series: [{ name, values: shown.map(p => p.v) }], valueLabel: name, otherLast: parts.length > MAX_SHARE_PARTS, notes }
}

function scatter (spec: ChartSpec, table: ResultTable, title: string, subtitle: string | undefined, label: (s: string) => string, tx: VizText): ChartModel {
  const s = table.sample
  if (!s || s.rows.length < 3) throw new TableError('Scatter plots need a stats_correlation or stats_regression result.')
  const find = (name: string | undefined, fallback: number): number => {
    if (!name) return fallback
    const i = s.fields.findIndex(f => f.toLowerCase() === name.toLowerCase())
    if (i < 0) throw new TableError(`"${name}" is not in this result. Fields: ${s.fields.join(', ')}.`)
    return i
  }
  const reg = table.tool === 'stats_regression'
  const xi = find(spec.x, reg ? 1 : 0)
  const yi = find(spec.y, reg ? 0 : 1)
  if (xi === yi) throw new TableError('x and y must be different fields.')
  const points = s.rows.map(r => [r[xi], r[yi]] as [number, number])
  const notes: string[] = []
  if (s.total > points.length) notes.push(tx('vizSample', { shown: points.length, total: s.total }))
  return { type: 'scatter', title, subtitle, categories: [], series: [], points, xLabel: label(s.fields[xi]), yLabel: label(s.fields[yi]), fit: linearFit(points), notes }
}

export function linearFit (pts: Array<[number, number]>): { slope: number, intercept: number, r: number, n: number } | undefined {
  const n = pts.length
  if (n < 3) return undefined
  let sx = 0; let sy = 0
  for (const [x, y] of pts) { sx += x; sy += y }
  const mx = sx / n; const my = sy / n
  let sxx = 0; let syy = 0; let sxy = 0
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my) }
  if (sxx === 0 || syy === 0) return undefined
  const slope = sxy / sxx
  return { slope, intercept: my - slope * mx, r: sxy / Math.sqrt(sxx * syy), n }
}

function num (v: unknown, dir: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : (dir > 0 ? Infinity : -Infinity)
}

export function rowLabel (row: Record<string, unknown>, keys: string[]): string {
  return keys.map(k => (row[k] === null || row[k] === undefined ? '–' : String(row[k]))).join(' · ')
}

const STAT_IDS: Record<string, string> = { count: 'vizStatCount', sum: 'vizStatSum', mean: 'vizStatMean', avg: 'vizStatAvg', median: 'vizStatMedian', std: 'vizStatStd', stddev: 'vizStatStddev', min: 'vizStatMin', max: 'vizStatMax' }

export function seriesName (key: string, tx: VizText = defaultVizText): string {
  if (key === 'count') return tx('vizStatCount')
  const m = /^(count|sum|mean|median|std|min|max|avg|stddev)_(.+)$/.exec(key)
  return m ? tx('vizOf', { stat: tx(STAT_IDS[m[1]]), field: m[2] }) : key
}

function defaultTitle (t: ResultTable, tx: VizText): string {
  return t.labelKeys.length ? tx('vizBy', { value: seriesName(t.defaultValues[0] ?? 'value', tx), group: t.labelKeys.join(', ') }) : t.tool
}
