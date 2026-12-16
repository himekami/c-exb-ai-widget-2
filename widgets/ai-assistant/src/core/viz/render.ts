/**
 * Chart model -> SVG node tree. Pure layout code (no DOM), so it is unit tested
 * and used both for display (React) and export (string).
 * Mark specs: bars <= 24px with 4px rounded data-ends, 2px lines, 8px end dots with
 * a 2px surface ring, 2px surface gaps, hairline grid, text in text inks only.
 */
import { h, type SvgNode } from './svg'
import type { ChartModel } from './chart'
import { formatNumber, niceTicks, textWidth, truncate } from './format'
import { type VizText, defaultVizText } from './text'

export interface Ink {
  surface: string
  text: string
  text2: string
  grid: string
  axis: string
  series: string[]
  other: string
  /** Text drawn inside a filled series block, per slot. */
  onSeries: string[]
}

/** Reference categorical palette (validated light-mode steps). */
export const LIGHT_INK: Ink = {
  surface: '#ffffff',
  text: '#191919',
  text2: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  other: '#a3a3a3',
  onSeries: ['#ffffff', '#ffffff', '#ffffff', '#0b0b0b', '#ffffff', '#ffffff', '#ffffff', '#ffffff']
}

export const DARK_INK: Ink = {
  surface: '#191919',
  text: '#efefef',
  text2: '#9c9c9c',
  grid: '#303030',
  axis: '#474747',
  series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  other: '#6b6b6b',
  onSeries: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff']
}

/** Ink that follows the widget's CSS variables (light/dark switch in one place). */
export const CSS_INK: Ink = {
  surface: 'var(--aia-surface)',
  text: 'var(--aia-text)',
  text2: 'var(--aia-text2)',
  grid: 'var(--aia-grid)',
  axis: 'var(--aia-axis)',
  series: LIGHT_INK.series.map((_, i) => `var(--aia-s${i + 1})`),
  other: 'var(--aia-other)',
  onSeries: LIGHT_INK.series.map((_, i) => `var(--aia-on-s${i + 1})`)
}

export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

export interface Rendered { svg: SvgNode, width: number, height: number }

const W = 440
const PAD = 12
const FOCUS_LIMIT = 30

interface Ctx { ink: Ink, nodes: SvgNode[], y: number, focusable: boolean, locale: string, tx: VizText }

export function renderChart (m: ChartModel, ink: Ink = LIGHT_INK, locale = 'en', tx: VizText = defaultVizText): Rendered {
  const c: Ctx = { ink, nodes: [], y: PAD, focusable: true, locale, tx }
  header(c, m)
  if (m.series.length >= 2 && m.type !== 'share') legend(c, m.series.map((s, i) => ({ name: s.name, color: ink.series[i] })), m.type === 'line' ? 'line' : 'rect')
  switch (m.type) {
    case 'bar': bars(c, m); break
    case 'line': line(c, m); break
    case 'share': share(c, m); break
    case 'scatter': scatter(c, m); break
    default: columns(c, m, m.type === 'histogram')
  }
  footer(c, m)
  const height = Math.ceil(c.y + PAD)
  const svg = h('svg', {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: `0 0 ${W} ${height}`,
    width: W,
    height,
    role: 'img',
    'aria-label': m.title,
    'font-family': FONT
  }, h('title', {}, m.title), h('rect', { x: 0, y: 0, width: W, height, fill: ink.surface }), c.nodes)
  return { svg, width: W, height }
}

// ---------------------------------------------------------------- pieces

function text (x: number, y: number, s: string, attrs: Record<string, string | number> = {}): SvgNode {
  return h('text', { x: r1(x), y: r1(y), 'font-size': 11, ...attrs }, s)
}

function header (c: Ctx, m: ChartModel): void {
  c.nodes.push(text(PAD, c.y + 13, truncate(m.title, W - 2 * PAD, 14), { 'font-size': 14, 'font-weight': 600, fill: c.ink.text }))
  c.y += 20
  if (m.subtitle) {
    c.nodes.push(text(PAD, c.y + 12, truncate(m.subtitle, W - 2 * PAD), { fill: c.ink.text2 }))
    c.y += 17
  }
  c.y += 6
}

function legend (c: Ctx, items: Array<{ name: string, color: string, extra?: string }>, key: 'rect' | 'line'): void {
  let x = PAD
  c.y += 2
  for (const it of items) {
    const label = truncate(it.extra ? `${it.name} ${it.extra}` : it.name, 160)
    const w = 16 + textWidth(label) + 14
    if (x + w > W - PAD && x > PAD) { x = PAD; c.y += 16 }
    c.nodes.push(key === 'line'
      ? h('line', { x1: x, y1: c.y + 6, x2: x + 12, y2: c.y + 6, stroke: it.color, 'stroke-width': 2, 'stroke-linecap': 'round' })
      : h('rect', { x, y: c.y + 1, width: 10, height: 10, rx: 2, fill: it.color }))
    c.nodes.push(text(x + 16, c.y + 10, label, { fill: c.ink.text2 }))
    x += w
  }
  c.y += 22
}

function footer (c: Ctx, m: ChartModel): void {
  for (const n of m.notes) {
    c.nodes.push(text(PAD, c.y + 12, truncate(n, W - 2 * PAD, 10), { 'font-size': 10, fill: c.ink.text2 }))
    c.y += 14
  }
}

function valueDomain (vals: Array<number | null>): { ticks: number[], lo: number, hi: number } {
  const xs = vals.filter((v): v is number => v !== null && Number.isFinite(v))
  const lo = Math.min(0, ...xs); const hi = Math.max(0, ...xs)
  const ticks = niceTicks(lo, hi === lo ? lo + 1 : hi, 4)
  return { ticks, lo: ticks[0], hi: ticks[ticks.length - 1] }
}

function tickLabel (v: number, ticks: number[], locale: string): string {
  const big = Math.max(...ticks.map(Math.abs)) >= 10000
  return formatNumber(v, { compact: big, locale })
}

/** Bar path with a rounded data-end (4px) and a square end at the baseline. */
export function barPath (x: number, y: number, w: number, h2: number, end: 'top' | 'bottom' | 'right' | 'left'): string {
  const rr = Math.max(0, Math.min(4, w / 2, h2 / 2, end === 'left' || end === 'right' ? w : h2))
  const R = (n: number): string => r1(n).toString()
  if (end === 'top') return `M${R(x)},${R(y + h2)}V${R(y + rr)}Q${R(x)},${R(y)} ${R(x + rr)},${R(y)}H${R(x + w - rr)}Q${R(x + w)},${R(y)} ${R(x + w)},${R(y + rr)}V${R(y + h2)}Z`
  if (end === 'bottom') return `M${R(x)},${R(y)}V${R(y + h2 - rr)}Q${R(x)},${R(y + h2)} ${R(x + rr)},${R(y + h2)}H${R(x + w - rr)}Q${R(x + w)},${R(y + h2)} ${R(x + w)},${R(y + h2 - rr)}V${R(y)}Z`
  if (end === 'right') return `M${R(x)},${R(y)}H${R(x + w - rr)}Q${R(x + w)},${R(y)} ${R(x + w)},${R(y + rr)}V${R(y + h2 - rr)}Q${R(x + w)},${R(y + h2)} ${R(x + w - rr)},${R(y + h2)}H${R(x)}Z`
  return `M${R(x + w)},${R(y)}H${R(x + rr)}Q${R(x)},${R(y)} ${R(x)},${R(y + rr)}V${R(y + h2 - rr)}Q${R(x)},${R(y + h2)} ${R(x + rr)},${R(y + h2)}H${R(x + w)}Z`
}

function mark (c: Ctx, node: SvgNode, tip: string, count: number): SvgNode {
  node.attrs['data-tip'] = tip
  node.attrs.class = 'aia-mark'
  if (c.focusable && count <= FOCUS_LIMIT) { node.attrs.tabindex = 0; node.attrs['aria-label'] = tip.replace(/\n/g, ', ') }
  return node
}

function fmt (c: Ctx, v: number | null): string { return formatNumber(v, { locale: c.locale }) }

function tipFor (c: Ctx, m: ChartModel, i: number): string {
  const lines = [m.categories[i]]
  for (const s of m.series) lines.push(`${s.name}: ${s.values[i] === null ? c.tx('vizSuppressed') : fmt(c, s.values[i])}`)
  return lines.join('\n')
}

function yAxis (c: Ctx, ticks: number[], left: number, right: number, top: number, ph: number, y: (v: number) => number): void {
  for (const t of ticks) {
    c.nodes.push(h('line', { x1: left, x2: right, y1: r1(y(t)), y2: r1(y(t)), stroke: t === 0 ? c.ink.axis : c.ink.grid, 'stroke-width': 1 }))
    c.nodes.push(text(left - 6, y(t) + 4, tickLabel(t, ticks, c.locale), { 'text-anchor': 'end', fill: c.ink.text2 }))
  }
  void top; void ph
}

// ---------------------------------------------------------------- columns / histogram

function columns (c: Ctx, m: ChartModel, histogram: boolean): void {
  const all = m.series.flatMap(s => s.values)
  const { ticks, lo, hi } = valueDomain(all)
  const left = PAD + Math.max(...ticks.map(t => textWidth(tickLabel(t, ticks, c.locale)))) + 8
  const right = W - PAD
  const top = c.y + 14
  const ph = 170
  const y = (v: number): number => top + ph * (1 - (v - lo) / (hi - lo))
  yAxis(c, ticks, left, right, top, ph, y)
  const n = m.categories.length
  const band = (right - left) / n
  const ns = m.series.length
  const bw = histogram ? Math.max(1, band - 2) : Math.max(2, Math.min(24, (band * 0.7) / ns))
  const showValues = ns === 1 && n <= 12 && !histogram
  m.categories.forEach((cat, i) => {
    const gx = left + band * i + (band - bw * ns) / 2
    m.series.forEach((s, j) => {
      const v = s.values[i]
      if (v === null) return
      const y0 = y(0); const y1 = y(v)
      const node = h('path', { d: barPath(gx + j * bw, Math.min(y0, y1), Math.max(0.5, bw - (ns > 1 ? 2 : 0)), Math.max(0.5, Math.abs(y0 - y1)), v >= 0 ? 'top' : 'bottom'), fill: c.ink.series[j] })
      c.nodes.push(node)
      if (showValues) c.nodes.push(text(gx + bw / 2, v >= 0 ? y1 - 4 : y1 + 12, fmt(c, v), { 'text-anchor': 'middle', fill: c.ink.text }))
    })
    // Hit target: the whole band, taller than the mark.
    c.nodes.push(mark(c, h('rect', { x: r1(left + band * i), y: top, width: r1(band), height: ph, fill: 'transparent' }), tipFor(c, m, i), n))
  })
  // Category labels: thin out when they would collide.
  // Every bar keeps its (shortened) name while bands are wide enough; only narrow bands thin out.
  const maxLabel = Math.max(...m.categories.map(s => textWidth(s)))
  const every = band >= 40 ? 1 : Math.max(1, Math.ceil((Math.min(maxLabel, 90) + 6) / band))
  m.categories.forEach((cat, i) => {
    if (i % every !== 0) return
    c.nodes.push(text(left + band * (i + 0.5), top + ph + 14, truncate(cat, band * every - 12), { 'text-anchor': 'middle', fill: c.ink.text2 }))
  })
  c.y = top + ph + 22
  if (m.valueLabel && m.series.length === 1) c.nodes.push(text(left, top - 4, m.valueLabel, { fill: c.ink.text2, 'font-size': 10 }))
}

// ---------------------------------------------------------------- horizontal bars

function bars (c: Ctx, m: ChartModel): void {
  const ns = m.series.length
  const thick = ns === 1 ? 18 : Math.max(6, Math.min(14, 36 / ns))
  const rowH = thick * ns + (ns - 1) * 2 + 10
  const labelW = Math.min(150, Math.max(...m.categories.map(s => textWidth(s))) + 4)
  const valueW = 52
  const left = PAD + labelW + 8
  const right = W - PAD - valueW
  const all = m.series.flatMap(s => s.values)
  const { lo, hi } = valueDomain(all)
  const x = (v: number): number => left + (right - left) * (v - lo) / (hi - lo)
  const top = c.y + 4
  c.nodes.push(h('line', { x1: r1(x(0)), x2: r1(x(0)), y1: top, y2: top + rowH * m.categories.length, stroke: c.ink.axis, 'stroke-width': 1 }))
  m.categories.forEach((cat, i) => {
    const ry = top + rowH * i
    c.nodes.push(text(left - 8, ry + rowH / 2 + 4, truncate(cat, labelW), { 'text-anchor': 'end', fill: c.ink.text }))
    m.series.forEach((s, j) => {
      const v = s.values[i]
      const by = ry + 5 + j * (thick + 2)
      if (v === null) { c.nodes.push(text(x(0) + 4, by + thick / 2 + 4, '–', { fill: c.ink.text2 })); return }
      const x0 = x(0); const x1 = x(v)
      c.nodes.push(h('path', { d: barPath(Math.min(x0, x1), by, Math.max(0.5, Math.abs(x1 - x0)), thick, v >= 0 ? 'right' : 'left'), fill: c.ink.series[j] }))
      if (ns === 1 || thick >= 10) c.nodes.push(text(v >= 0 ? x1 + 4 : x1 - 4, by + thick / 2 + 4, fmt(c, v), { 'text-anchor': v >= 0 ? 'start' : 'end', fill: c.ink.text, 'font-size': ns === 1 ? 11 : 10 }))
    })
    c.nodes.push(mark(c, h('rect', { x: PAD, y: r1(ry), width: W - 2 * PAD, height: rowH, fill: 'transparent' }), tipFor(c, m, i), m.categories.length))
  })
  c.y = top + rowH * m.categories.length + 6
}

// ---------------------------------------------------------------- line

function line (c: Ctx, m: ChartModel): void {
  const all = m.series.flatMap(s => s.values)
  const { ticks, lo, hi } = valueDomain(all)
  const left = PAD + Math.max(...ticks.map(t => textWidth(tickLabel(t, ticks, c.locale)))) + 8
  const endLabelW = m.series.length <= 4 ? Math.max(...m.series.map(s => textWidth(fmt(c, lastValue(s.values))))) + 12 : 0
  const right = W - PAD - endLabelW
  const top = c.y + 14
  const ph = 170
  const n = m.categories.length
  const xAt = (i: number): number => left + (right - left) * (n === 1 ? 0.5 : i / (n - 1))
  const y = (v: number): number => top + ph * (1 - (v - lo) / (hi - lo))
  yAxis(c, ticks, left, right, top, ph, y)
  m.series.forEach((s, j) => {
    let d = ''
    let pen = false
    s.values.forEach((v, i) => {
      if (v === null) { pen = false; return }
      d += `${pen ? 'L' : 'M'}${r1(xAt(i))},${r1(y(v))}`
      pen = true
    })
    c.nodes.push(h('path', { d, fill: 'none', stroke: c.ink.series[j], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))
    const li = lastIndex(s.values)
    if (li >= 0) {
      const v = s.values[li] as number
      c.nodes.push(h('circle', { cx: r1(xAt(li)), cy: r1(y(v)), r: 4, fill: c.ink.series[j], stroke: c.ink.surface, 'stroke-width': 2 }))
      if (endLabelW) c.nodes.push(text(xAt(li) + 8, y(v) + 4, fmt(c, v), { fill: c.ink.text }))
    }
  })
  // Crosshair-style hit bands: one per x position, tooltip lists every series.
  const bandW = (right - left) / Math.max(1, n - 1)
  m.categories.forEach((_, i) => {
    const x0 = Math.max(left - 4, xAt(i) - bandW / 2)
    c.nodes.push(mark(c, h('rect', { x: r1(x0), y: top, width: r1(Math.max(2, Math.min(bandW, right + 4 - x0))), height: ph, fill: 'transparent', 'data-x': r1(xAt(i)) }), tipFor(c, m, i), n))
  })
  // X labels: first, last and a few in between.
  const maxLabels = Math.max(2, Math.floor((right - left) / 70))
  const step = Math.max(1, Math.ceil((n - 1) / (maxLabels - 1)))
  for (let i = 0; i < n; i += step) {
    if (n - 1 - i < step / 2 && i !== n - 1 && i !== 0) continue
    c.nodes.push(text(xAt(i), top + ph + 14, m.categories[i], { 'text-anchor': i === 0 ? 'start' : 'middle', fill: c.ink.text2 }))
  }
  if (n > 1 && (n - 1) % step !== 0) c.nodes.push(text(xAt(n - 1), top + ph + 14, m.categories[n - 1], { 'text-anchor': 'end', fill: c.ink.text2 }))
  c.y = top + ph + 22
  if (m.valueLabel && m.series.length === 1) c.nodes.push(text(left, top - 4, m.valueLabel, { fill: c.ink.text2, 'font-size': 10 }))
}

function lastIndex (vs: Array<number | null>): number {
  for (let i = vs.length - 1; i >= 0; i--) if (vs[i] !== null) return i
  return -1
}

function lastValue (vs: Array<number | null>): number | null {
  const i = lastIndex(vs)
  return i < 0 ? null : vs[i]
}

// ---------------------------------------------------------------- share (tall segmented bar)

function share (c: Ctx, m: ChartModel): void {
  const vals = m.series[0].values.map(v => v ?? 0)
  const total = vals.reduce((a, b) => a + b, 0)
  const left = PAD; const width = W - 2 * PAD
  const top = c.y + 4
  const BAR = 28
  let x = left
  const items: Array<{ name: string, color: string, extra?: string }> = []
  vals.forEach((v, i) => {
    const w = width * v / total
    const isOther = !!m.otherLast && i === vals.length - 1
    const fill = isOther ? c.ink.other : c.ink.series[i]
    const pct = total ? v / total * 100 : 0
    const pctText = `${formatNumber(pct, { compact: false, digits: 2, locale: c.locale })}%`
    const bw = Math.max(0.5, w - (i < vals.length - 1 ? 2 : 0))
    c.nodes.push(h('rect', { x: r1(x), y: top, width: r1(bw), height: BAR, rx: Math.min(4, bw / 2), fill }))
    const fits = textWidth(pctText) + 12 <= bw
    if (fits) c.nodes.push(text(x + 6, top + BAR / 2 + 4, pctText, { fill: isOther ? '#0b0b0b' : c.ink.onSeries[i], 'font-weight': 600 }))
    c.nodes.push(mark(c, h('rect', { x: r1(x), y: top - 4, width: r1(Math.max(4, w)), height: BAR + 8, fill: 'transparent' }), `${m.categories[i]}\n${m.series[0].name}: ${fmt(c, v)} (${pctText})`, vals.length))
    items.push({ name: m.categories[i], color: fill, extra: fits ? undefined : pctText })
    x += w
  })
  c.y = top + BAR + 8
  legend(c, items, 'rect')
}

// ---------------------------------------------------------------- scatter

function scatter (c: Ctx, m: ChartModel): void {
  const pts = m.points ?? []
  const xs = pts.map(p => p[0]); const ys = pts.map(p => p[1])
  const xt = niceTicks(Math.min(...xs), Math.max(...xs), 5)
  const yt = niceTicks(Math.min(...ys), Math.max(...ys), 4)
  const left = PAD + Math.max(...yt.map(t => textWidth(tickLabel(t, yt, c.locale)))) + 8
  const right = W - PAD
  const top = c.y + 14
  const ph = 200
  const x = (v: number): number => left + (right - left) * (v - xt[0]) / (xt[xt.length - 1] - xt[0])
  const y = (v: number): number => top + ph * (1 - (v - yt[0]) / (yt[yt.length - 1] - yt[0]))
  for (const t of yt) {
    c.nodes.push(h('line', { x1: left, x2: right, y1: r1(y(t)), y2: r1(y(t)), stroke: c.ink.grid, 'stroke-width': 1 }))
    c.nodes.push(text(left - 6, y(t) + 4, tickLabel(t, yt, c.locale), { 'text-anchor': 'end', fill: c.ink.text2 }))
  }
  xt.forEach((t, i) => {
    const anchor = i === xt.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'
    c.nodes.push(text(x(t), top + ph + 14, tickLabel(t, xt, c.locale), { 'text-anchor': anchor, fill: c.ink.text2 }))
  })
  c.nodes.push(h('line', { x1: left, x2: right, y1: top + ph, y2: top + ph, stroke: c.ink.axis, 'stroke-width': 1 }))
  const dense = pts.length > 300
  const dots = pts.map(([px, py]) => {
    const node = h('circle', { cx: r1(x(px)), cy: r1(y(py)), r: dense ? 3 : 4, fill: c.ink.series[0], 'fill-opacity': dense ? 0.55 : 0.85, stroke: c.ink.surface, 'stroke-width': dense ? 1 : 2 })
    if (!dense) { node.attrs['data-tip'] = `${m.xLabel ?? 'x'}: ${fmt(c, px)}\n${m.yLabel ?? 'y'}: ${fmt(c, py)}`; node.attrs.class = 'aia-mark' }
    return node
  })
  c.nodes.push(h('g', {}, dots))
  if (m.fit) {
    const x0 = xt[0]; const x1 = xt[xt.length - 1]
    const clampY = (v: number): number => Math.max(yt[0], Math.min(yt[yt.length - 1], v))
    const fy0 = clampY(m.fit.intercept + m.fit.slope * x0); const fy1 = clampY(m.fit.intercept + m.fit.slope * x1)
    const ax0 = m.fit.slope ? (fy0 - m.fit.intercept) / m.fit.slope : x0
    const ax1 = m.fit.slope ? (fy1 - m.fit.intercept) / m.fit.slope : x1
    c.nodes.push(h('line', { x1: r1(x(ax0)), y1: r1(y(fy0)), x2: r1(x(ax1)), y2: r1(y(fy1)), stroke: c.ink.text2, 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }))
    const label = c.tx('vizFit', { r: formatNumber(m.fit.r, { compact: false, digits: 2, locale: c.locale }) })
    c.nodes.push(text(right, top - 4, label, { 'text-anchor': 'end', fill: c.ink.text2, 'font-size': 10 }))
  }
  if (m.yLabel) c.nodes.push(text(left, top - 4, truncate(m.yLabel, 200, 10), { fill: c.ink.text2, 'font-size': 10 }))
  c.y = top + ph + 20
  if (m.xLabel) { c.nodes.push(text((left + right) / 2, c.y + 10, truncate(m.xLabel, 300, 10), { 'text-anchor': 'middle', fill: c.ink.text2, 'font-size': 10 })); c.y += 16 }
}

function r1 (v: number): number { return Math.round(v * 10) / 10 }

/** Rows for the accessible table view and CSV export. */
export function chartTable (m: ChartModel, locale = 'en'): { headers: string[], rows: string[][], raw: Array<Array<string | number | null>> } {
  if (m.type === 'scatter') {
    const raw = (m.points ?? []).map(p => [p[0], p[1]])
    return { headers: [m.xLabel ?? 'x', m.yLabel ?? 'y'], rows: raw.slice(0, 200).map(r => r.map(v => formatNumber(v, { compact: false, locale }))), raw }
  }
  const raw = m.categories.map((cat, i) => [cat, ...m.series.map(s => s.values[i])])
  return {
    headers: [m.categoryLabel || '', ...m.series.map(s => s.name)],
    rows: raw.map(r => r.map((v, j) => (j === 0 ? String(v) : formatNumber(v as number | null, { compact: false, locale })))),
    raw
  }
}

export function toCsv (headers: string[], raw: Array<Array<string | number | null>>): string {
  const cell = (v: string | number | null): string => {
    if (v === null) return ''
    let s = String(v)
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}` // avoid spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [headers, ...raw].map(r => r.map(cell).join(',')).join('\r\n')
}
