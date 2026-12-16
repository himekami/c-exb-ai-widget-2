/**
 * Local statistics over a Dataset. Results contain aggregates only; category values are
 * replaced with codes and groups smaller than minGroupSize are suppressed.
 */
import { ckmeans, mean, median, quantileSorted, sampleCorrelation, sampleStandardDeviation } from 'simple-statistics'
import type { Dataset, FieldInfo } from '../data/service'
import type { CategoryMasker } from '../privacy/masker'
import { domainLabel } from '../privacy/fields'
import { fUpper, tTwoSided } from './dist'

export interface Policy {
  minGroupSize: number
  allowExtremes: boolean
}

export class StatsError extends Error {
  constructor (message: string) { super(message); this.name = 'StatsError' }
}

/** Round to 5 significant digits for compact, readable output. */
export function r (x: number | null | undefined): number | null {
  if (x === null || x === undefined || !Number.isFinite(x)) return null
  if (x === 0) return 0
  return Number(x.toPrecision(5))
}

function fieldOf (ds: Dataset, name: string): FieldInfo {
  const f = ds.fields.find(x => x.name.toLowerCase() === name.toLowerCase())
  if (!f) throw new StatsError(`Field ${name} was not loaded.`)
  return f
}

export function numbers (ds: Dataset, field: string): number[] {
  const f = fieldOf(ds, field)
  if (f.kind !== 'numeric' && f.kind !== 'date') throw new StatsError(`${f.name} is not numeric.`)
  const out: number[] = []
  for (const row of ds.rows) {
    const v = row[f.name]
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v)
  }
  return out
}

function std (xs: number[]): number | null {
  return xs.length > 1 ? sampleStandardDeviation(xs) : null
}

// ---------------------------------------------------------------- describe

export function describe (ds: Dataset, fieldNames: string[], policy: Policy, masker: CategoryMasker): Record<string, unknown> {
  const out: Record<string, unknown> = { records: ds.rows.length }
  const per: Record<string, unknown> = {}
  for (const name of fieldNames) {
    const f = fieldOf(ds, name)
    const nulls = ds.rows.filter(row => row[f.name] === null || row[f.name] === undefined || row[f.name] === '').length
    if (f.kind === 'numeric') per[f.name] = describeNumeric(numbers(ds, f.name), nulls, policy)
    else if (f.kind === 'date') per[f.name] = describeDate(numbers(ds, f.name), nulls, policy)
    else if (f.kind === 'category') per[f.name] = describeCategory(ds, f, nulls, policy, masker)
    else per[f.name] = { kind: f.kind, note: 'not analysed' }
  }
  out.fields = per
  return out
}

function describeNumeric (xs: number[], nulls: number, policy: Policy): Record<string, unknown> {
  if (xs.length < policy.minGroupSize) return { kind: 'numeric', n: xs.length, nulls, suppressed: true }
  const s = xs.slice().sort((a, b) => a - b)
  const out: Record<string, unknown> = {
    kind: 'numeric',
    n: xs.length,
    nulls,
    mean: r(mean(s)),
    median: r(median(s)),
    std: r(std(s)),
    q1: r(quantileSorted(s, 0.25)),
    q3: r(quantileSorted(s, 0.75)),
    sum: r(s.reduce((a, b) => a + b, 0))
  }
  if (policy.allowExtremes) { out.min = r(s[0]); out.max = r(s[s.length - 1]) } else {
    out.p05 = r(quantileSorted(s, 0.05)); out.p95 = r(quantileSorted(s, 0.95))
  }
  return out
}

function describeDate (xs: number[], nulls: number, policy: Policy): Record<string, unknown> {
  if (xs.length < policy.minGroupSize) return { kind: 'date', n: xs.length, nulls, suppressed: true }
  const s = xs.slice().sort((a, b) => a - b)
  const iso = (t: number): string => new Date(t).toISOString().slice(0, 10)
  const out: Record<string, unknown> = { kind: 'date', n: xs.length, nulls, median: iso(median(s)) }
  if (policy.allowExtremes) { out.earliest = iso(s[0]); out.latest = iso(s[s.length - 1]) } else {
    out.p05 = iso(quantileSorted(s, 0.05)); out.p95 = iso(quantileSorted(s, 0.95))
  }
  return out
}

function describeCategory (ds: Dataset, f: FieldInfo, nulls: number, policy: Policy, masker: CategoryMasker): Record<string, unknown> {
  const counts = new Map<unknown, number>()
  for (const row of ds.rows) {
    const v = row[f.name]
    if (v === null || v === undefined || v === '') continue
    counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const shown = sorted.filter(([, c]) => c >= policy.minGroupSize)
  return {
    kind: 'category',
    n: ds.rows.length - nulls,
    nulls,
    distinct: counts.size,
    top: shown.slice(0, 10).map(([v, c]) => ({ value: keyFor(ds, f, v, masker), count: c })),
    suppressed_groups: sorted.length - shown.length
  }
}

function keyFor (ds: Dataset, f: FieldInfo, v: unknown, masker: CategoryMasker): unknown {
  if (v === null || v === undefined || v === '') return 'NULL'
  if (f.masked) return masker.code(ds.layerId, f.name, v, domainLabel(f, v))
  return v
}

// ---------------------------------------------------------------- group

export type AggStat = 'count' | 'sum' | 'mean' | 'median' | 'min' | 'max' | 'std'

export interface Aggregate { field?: string, stat: AggStat }

export interface GroupOptions {
  sortBy?: string
  order?: 'asc' | 'desc'
  limit?: number
}

export function group (ds: Dataset, by: string[], aggregates: Aggregate[], opts: GroupOptions, policy: Policy, masker: CategoryMasker): Record<string, unknown> {
  if (!by.length || by.length > 3) throw new StatsError('Group by 1 to 3 fields.')
  const byFields = by.map(b => fieldOf(ds, b))
  for (const f of byFields) {
    if (f.kind === 'date') throw new StatsError(`Use stats_trend to group by the date field ${f.name}.`)
  }
  const aggs = aggregates.length ? aggregates : [{ stat: 'count' as AggStat }]
  for (const a of aggs) {
    if ((a.stat === 'min' || a.stat === 'max') && !policy.allowExtremes) throw new StatsError('min and max are disabled by the guardrails.')
    if (a.stat !== 'count') {
      if (!a.field) throw new StatsError(`${a.stat} needs a field.`)
      if (fieldOf(ds, a.field).kind !== 'numeric') throw new StatsError(`${a.field} is not numeric.`)
    }
  }
  const groups = new Map<string, { keys: unknown[], idx: number[] }>()
  ds.rows.forEach((row, i) => {
    const keys = byFields.map(f => row[f.name] ?? null)
    const k = JSON.stringify(keys)
    let g = groups.get(k)
    if (!g) { g = { keys, idx: [] }; groups.set(k, g) }
    g.idx.push(i)
  })
  const rows: Array<Record<string, unknown>> = []
  let suppressedGroups = 0
  let suppressedRecords = 0
  for (const g of groups.values()) {
    if (g.idx.length < policy.minGroupSize) { suppressedGroups++; suppressedRecords += g.idx.length; continue }
    const out: Record<string, unknown> = {}
    byFields.forEach((f, j) => { out[f.name] = keyFor(ds, f, g.keys[j], masker) })
    out.count = g.idx.length
    for (const a of aggs) {
      if (a.stat === 'count') continue
      const xs = g.idx.map(i => ds.rows[i][a.field as string]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      out[`${a.stat}_${a.field}`] = xs.length ? r(aggregate(a.stat, xs)) : null
    }
    rows.push(out)
  }
  const sortKey = opts.sortBy && (opts.sortBy === 'count' || rows.some(x => opts.sortBy! in x)) ? opts.sortBy : 'count'
  const dir = opts.order === 'asc' ? 1 : -1
  rows.sort((a, b) => dir * (((a[sortKey] as number) ?? -Infinity) - ((b[sortKey] as number) ?? -Infinity)))
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20))
  return {
    records: ds.rows.length,
    total_groups: groups.size,
    shown_groups: Math.min(limit, rows.length),
    groups: rows.slice(0, limit),
    suppressed_groups: suppressedGroups,
    suppressed_records: suppressedRecords,
    min_group_size: policy.minGroupSize
  }
}

function aggregate (stat: AggStat, xs: number[]): number | null {
  switch (stat) {
    case 'sum': return xs.reduce((a, b) => a + b, 0)
    case 'mean': return mean(xs)
    case 'median': return median(xs)
    case 'min': return Math.min(...xs)
    case 'max': return Math.max(...xs)
    case 'std': return std(xs)
    default: return xs.length
  }
}

// ---------------------------------------------------------------- histogram

export function histogram (ds: Dataset, field: string, bins: number, method: 'equal' | 'quantile' | 'natural', policy: Policy): Record<string, unknown> {
  const xs = numbers(ds, field).sort((a, b) => a - b)
  if (xs.length < policy.minGroupSize) throw new StatsError('Too few values to build a histogram.')
  const k = Math.max(2, Math.min(30, Math.round(bins)))
  let edges: number[]
  if (method === 'quantile') {
    edges = Array.from({ length: k + 1 }, (_, i) => quantileSorted(xs, i / k))
  } else if (method === 'natural') {
    const clusters = ckmeans(xs, Math.min(k, new Set(xs).size))
    edges = [clusters[0][0], ...clusters.map(c => c[c.length - 1])]
  } else {
    const lo = xs[0]; const hi = xs[xs.length - 1]
    edges = Array.from({ length: k + 1 }, (_, i) => lo + (hi - lo) * i / k)
  }
  edges = [...new Set(edges)]
  if (edges.length < 2) edges = [xs[0], xs[xs.length - 1]]
  const counts = new Array(edges.length - 1).fill(0)
  for (const x of xs) {
    let i = edges.length - 2
    for (let j = 1; j < edges.length; j++) if (x < edges[j]) { i = j - 1; break }
    counts[i]++
  }
  const out = counts.map((c, i) => ({
    from: i === 0 && !policy.allowExtremes ? null : r(edges[i]),
    to: i === counts.length - 1 && !policy.allowExtremes ? null : r(edges[i + 1]),
    count: c > 0 && c < policy.minGroupSize ? null : c,
    ...(c > 0 && c < policy.minGroupSize ? { note: `fewer than ${policy.minGroupSize}` } : {})
  }))
  return { field: fieldOf(ds, field).name, n: xs.length, method, bins: out }
}

// ---------------------------------------------------------------- correlation

function ranks (xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0])
  const out = new Array(xs.length)
  for (let i = 0; i < idx.length;) {
    let j = i
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++
    const rank = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) out[idx[k][1]] = rank
    i = j + 1
  }
  return out
}

export function pairwise (ds: Dataset, a: string, b: string): [number[], number[]] {
  const fa = fieldOf(ds, a).name; const fb = fieldOf(ds, b).name
  const xs: number[] = []; const ys: number[] = []
  for (const row of ds.rows) {
    const x = row[fa]; const y = row[fb]
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y) }
  }
  return [xs, ys]
}

export function corr (xs: number[], ys: number[], method: 'pearson' | 'spearman'): { r: number, p: number, n: number } {
  const n = xs.length
  if (n < 3) return { r: NaN, p: NaN, n }
  const rr = method === 'spearman' ? sampleCorrelation(ranks(xs), ranks(ys)) : sampleCorrelation(xs, ys)
  const t = rr * Math.sqrt((n - 2) / Math.max(1e-15, 1 - rr * rr))
  return { r: rr, p: Math.abs(rr) >= 1 ? 0 : tTwoSided(t, n - 2), n }
}

export function correlation (ds: Dataset, fields: string[], method: 'pearson' | 'spearman', policy: Policy): Record<string, unknown> {
  if (fields.length < 2 || fields.length > 8) throw new StatsError('Give 2 to 8 numeric fields.')
  const names = fields.map(f => fieldOf(ds, f).name)
  for (const n of names) if (fieldOf(ds, n).kind !== 'numeric') throw new StatsError(`${n} is not numeric.`)
  const pairs: Array<Record<string, unknown>> = []
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const [xs, ys] = pairwise(ds, names[i], names[j])
      if (xs.length < Math.max(3, policy.minGroupSize)) { pairs.push({ a: names[i], b: names[j], n: xs.length, note: 'too few values' }); continue }
      const c = corr(xs, ys, method)
      pairs.push({ a: names[i], b: names[j], n: c.n, r: r(c.r), p: r(c.p), strength: strength(c.r) })
    }
  }
  return { method, pairs }
}

function strength (x: number): string {
  const a = Math.abs(x)
  const dir = x >= 0 ? 'positive' : 'negative'
  if (!Number.isFinite(a)) return 'undefined'
  if (a < 0.1) return 'none'
  if (a < 0.3) return `weak ${dir}`
  if (a < 0.5) return `moderate ${dir}`
  return `strong ${dir}`
}

// ---------------------------------------------------------------- regression

/** Solve A x = b (A square) by Gaussian elimination with partial pivoting; also returns inverse(A). */
export function solve (A: number[][], b: number[]): { x: number[], inv: number[][] } {
  const n = A.length
  const M = A.map((row, i) => [...row, b[i], ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r2 = c + 1; r2 < n; r2++) if (Math.abs(M[r2][c]) > Math.abs(M[p][c])) p = r2
    if (Math.abs(M[p][c]) < 1e-12) throw new StatsError('The explanatory fields are collinear (or constant); remove one.')
    ;[M[c], M[p]] = [M[p], M[c]]
    const piv = M[c][c]
    for (let k = c; k < M[c].length; k++) M[c][k] /= piv
    for (let r2 = 0; r2 < n; r2++) {
      if (r2 === c) continue
      const f = M[r2][c]
      if (f === 0) continue
      for (let k = c; k < M[r2].length; k++) M[r2][k] -= f * M[c][k]
    }
  }
  return { x: M.map(row => row[n]), inv: M.map(row => row.slice(n + 1)) }
}

export function ols (y: number[], X: number[][]): { coef: number[], se: number[], t: number[], p: number[], r2: number, adjR2: number, f: number, pF: number, n: number, k: number, rmse: number } {
  const n = y.length
  const k = X[0].length // includes intercept
  const XtX = Array.from({ length: k }, () => new Array(k).fill(0))
  const Xty = new Array(k).fill(0)
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) {
      Xty[a] += X[i][a] * y[i]
      for (let b = 0; b < k; b++) XtX[a][b] += X[i][a] * X[i][b]
    }
  }
  const { x: coef, inv } = solve(XtX, Xty)
  const ybar = y.reduce((s, v) => s + v, 0) / n
  let sse = 0; let sst = 0
  for (let i = 0; i < n; i++) {
    const fit = X[i].reduce((s, v, j) => s + v * coef[j], 0)
    sse += (y[i] - fit) ** 2
    sst += (y[i] - ybar) ** 2
  }
  const df = n - k
  const sigma2 = sse / df
  const se = inv.map((row, i) => Math.sqrt(Math.max(0, row[i] * sigma2)))
  const t = coef.map((c, i) => c / se[i])
  const p = t.map(tv => tTwoSided(tv, df))
  const r2 = sst > 0 ? 1 - sse / sst : NaN
  const adjR2 = 1 - (1 - r2) * (n - 1) / df
  const f = k > 1 ? ((sst - sse) / (k - 1)) / sigma2 : NaN
  return { coef, se, t, p, r2, adjR2, f, pF: fUpper(f, k - 1, df), n, k, rmse: Math.sqrt(sse / n) }
}

export function regression (ds: Dataset, yField: string, xFields: string[], policy: Policy): Record<string, unknown> {
  if (!xFields.length || xFields.length > 6) throw new StatsError('Give 1 to 6 explanatory fields.')
  const yName = fieldOf(ds, yField).name
  const xNames = xFields.map(f => fieldOf(ds, f).name)
  for (const n of [yName, ...xNames]) if (fieldOf(ds, n).kind !== 'numeric') throw new StatsError(`${n} is not numeric.`)
  const y: number[] = []; const X: number[][] = []
  for (const row of ds.rows) {
    const vals = [row[yName], ...xNames.map(n => row[n])]
    if (vals.every(v => typeof v === 'number' && Number.isFinite(v))) {
      y.push(vals[0] as number)
      X.push([1, ...(vals.slice(1) as number[])])
    }
  }
  const need = Math.max(policy.minGroupSize, xNames.length + 3)
  if (y.length < need) throw new StatsError(`Too few complete records (${y.length}); at least ${need} are needed.`)
  const m = ols(y, X)
  return {
    dependent: yName,
    n: m.n,
    r2: r(m.r2),
    adj_r2: r(m.adjR2),
    f: r(m.f),
    p_f: r(m.pF),
    rmse: r(m.rmse),
    coefficients: ['(intercept)', ...xNames].map((name, i) => ({ term: name, estimate: r(m.coef[i]), std_error: r(m.se[i]), t: r(m.t[i]), p: r(m.p[i]) }))
  }
}

// ---------------------------------------------------------------- trend

export type Interval = 'year' | 'quarter' | 'month' | 'week' | 'day'

export function periodStart (t: number, interval: Interval): number {
  const d = new Date(t)
  const y = d.getUTCFullYear(); const m = d.getUTCMonth()
  switch (interval) {
    case 'year': return Date.UTC(y, 0, 1)
    case 'quarter': return Date.UTC(y, m - (m % 3), 1)
    case 'month': return Date.UTC(y, m, 1)
    case 'week': {
      const day = Date.UTC(y, m, d.getUTCDate())
      const dow = (new Date(day).getUTCDay() + 6) % 7 // Monday = 0
      return day - dow * 86400000
    }
    default: return Date.UTC(y, m, d.getUTCDate())
  }
}

export function nextPeriod (t: number, interval: Interval): number {
  const d = new Date(t)
  const y = d.getUTCFullYear(); const m = d.getUTCMonth()
  switch (interval) {
    case 'year': return Date.UTC(y + 1, 0, 1)
    case 'quarter': return Date.UTC(y, m + 3, 1)
    case 'month': return Date.UTC(y, m + 1, 1)
    case 'week': return t + 7 * 86400000
    default: return t + 86400000
  }
}

export function periodLabel (t: number, interval: Interval): string {
  const d = new Date(t)
  const y = d.getUTCFullYear(); const m = d.getUTCMonth() + 1
  if (interval === 'year') return String(y)
  if (interval === 'quarter') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`
  if (interval === 'month') return `${y}-${String(m).padStart(2, '0')}`
  return d.toISOString().slice(0, 10)
}

export function trend (ds: Dataset, dateField: string, interval: Interval, valueField: string | undefined, stat: 'count' | 'sum' | 'mean', policy: Policy): Record<string, unknown> {
  const df = fieldOf(ds, dateField)
  if (df.kind !== 'date') throw new StatsError(`${df.name} is not a date field.`)
  const vf = valueField ? fieldOf(ds, valueField) : undefined
  if (stat !== 'count' && (!vf || vf.kind !== 'numeric')) throw new StatsError(`${stat} needs a numeric value field.`)
  const buckets = new Map<number, number[]>()
  let undated = 0
  for (const row of ds.rows) {
    const t = row[df.name]
    if (typeof t !== 'number') { undated++; continue }
    const k = periodStart(t, interval)
    let arr = buckets.get(k)
    if (!arr) { arr = []; buckets.set(k, arr) }
    const v = vf ? row[vf.name] : 1
    if (stat === 'count' || (typeof v === 'number' && Number.isFinite(v))) arr.push(stat === 'count' ? 1 : v as number)
  }
  if (!buckets.size) throw new StatsError('No dated records.')
  const keys = [...buckets.keys()].sort((a, b) => a - b)
  const series: Array<{ period: string, n: number, value: number | null }> = []
  for (let t = keys[0], guard = 0; t <= keys[keys.length - 1]; t = nextPeriod(t, interval), guard++) {
    if (guard > 400) throw new StatsError('Too many periods; use a coarser interval.')
    const xs = buckets.get(t) ?? []
    let value: number | null
    if (stat === 'count') value = xs.length
    else if (xs.length < policy.minGroupSize) value = null
    else value = r(stat === 'sum' ? xs.reduce((a, b) => a + b, 0) : mean(xs))
    series.push({ period: periodLabel(t, interval), n: xs.length, value })
  }
  const pts = series.map((s, i) => [i, s.value] as const).filter((p): p is readonly [number, number] => p[1] !== null)
  let fit: Record<string, unknown> = { note: 'too few periods for a trend test' }
  if (pts.length >= 3) {
    const m = ols(pts.map(p => p[1]), pts.map(p => [1, p[0]]))
    const sp = corr(pts.map(p => p[0]), pts.map(p => p[1]), 'spearman')
    const first = pts[0][1]; const last = pts[pts.length - 1][1]
    fit = {
      slope_per_period: r(m.coef[1]),
      p_value: r(m.p[1]),
      r2: r(m.r2),
      spearman_rho: r(sp.r),
      spearman_p: r(sp.p),
      change_first_to_last_pct: first !== 0 ? r((last - first) / Math.abs(first) * 100) : null,
      direction: m.p[1] < 0.05 ? (m.coef[1] > 0 ? 'increasing' : 'decreasing') : 'no significant trend'
    }
  }
  return {
    date_field: df.name,
    interval,
    stat,
    ...(vf ? { value_field: vf.name } : {}),
    undated_records: undated,
    periods: series.length,
    series: series.length > 60 ? undefined : series,
    series_note: series.length > 60 ? `${series.length} periods; the full series is kept in the widget for charts.` : undefined,
    trend: fit,
    /** Local only: removed by the tool before anything goes to the LLM. */
    full_series: series
  }
}
