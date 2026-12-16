/** Number formatting and axis ticks for charts. */

export function formatNumber (v: number | null | undefined, opts: { compact?: boolean, digits?: number, locale?: string } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–'
  const locale = opts.locale ?? 'en'
  const a = Math.abs(v)
  if (opts.compact !== false && a >= 10000) {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  }
  if (Number.isInteger(v)) return new Intl.NumberFormat(locale).format(v)
  const digits = opts.digits ?? 3
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: Math.max(digits, Math.ceil(Math.log10(a + 1))), maximumFractionDigits: a < 1 ? digits : 2 }).format(v)
}

export function formatValue (v: number | null | undefined, format: 'number' | 'percent' | 'integer' = 'number', unit = '', locale = 'en'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–'
  let s: string
  if (format === 'percent') s = `${formatNumber(v, { compact: false, digits: 3, locale })}%`
  else if (format === 'integer') s = formatNumber(Math.round(v), { locale })
  else s = formatNumber(v, { locale })
  return unit ? `${s} ${unit}` : s
}

/** "Nice" tick values covering [lo, hi], about `count` ticks. */
export function niceTicks (lo: number, hi: number, count = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1]
  if (lo === hi) { if (lo === 0) return [0, 1]; lo = Math.min(0, lo); hi = Math.max(0, hi) }
  const step = niceStep((hi - lo) / Math.max(1, count))
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const out: number[] = []
  for (let v = start, i = 0; v <= end + step / 2 && i < 50; v += step, i++) out.push(Number(v.toPrecision(12)))
  return out
}

function niceStep (raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

/** Rough text width for an 11px system sans (no DOM measurement in the core). */
export function textWidth (s: string, px = 11): number {
  let w = 0
  for (const ch of s) w += /[MW@%]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : /[iljtf.,:;'| ]/.test(ch) ? 0.3 : 0.56
  return w * px
}

export function truncate (s: string, maxPx: number, px = 11): string {
  if (textWidth(s, px) <= maxPx) return s
  let out = s
  while (out.length > 1 && textWidth(out + '…', px) > maxPx) out = out.slice(0, -1)
  return out + '…'
}
