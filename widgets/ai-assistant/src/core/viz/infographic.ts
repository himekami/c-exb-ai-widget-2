/**
 * Infographic models: KPI tiles whose values are read from stored results by path,
 * charts, and a short narrative written by the LLM.
 */
import { TableError } from './table'
import type { ChartModel } from './chart'

export interface KpiSpec {
  label: string
  result_id: string
  /** e.g. "inside", "trend.change_first_to_last_pct", "groups[0].count", "groups[ZONE=G3].mean_AREA" */
  value_path: string
  format?: 'number' | 'percent' | 'integer'
  unit?: string
  delta_path?: string
  delta_label?: string
}

export interface KpiModel {
  label: string
  /** Number, or a display string (category names are unmasked). */
  value: number | string | null
  format: 'number' | 'percent' | 'integer'
  unit?: string
  delta?: { value: number, label?: string }
}

export interface InfographicModel {
  title: string
  subtitle?: string
  kpis: KpiModel[]
  charts: ChartModel[]
  narrative: string
  sources: string[]
  notes: string[]
}

type Token = { key: string } | { index: number } | { match: [string, string] }

export function parsePath (path: string): Token[] {
  const tokens: Token[] = []
  const re = /([^.[\]]+)|\[(\d+)\]|\[\s*([^=\]]+?)\s*=\s*([^\]]*?)\s*\]/g
  let m: RegExpExecArray | null
  let consumed = 0
  const src = path.trim()
  while ((m = re.exec(src)) !== null) {
    const gap = src.slice(consumed, m.index).replace(/\./g, '')
    if (gap.trim()) throw new TableError(`Cannot read path "${path}".`)
    if (m[1] !== undefined) tokens.push({ key: m[1].trim() })
    else if (m[2] !== undefined) tokens.push({ index: Number(m[2]) })
    else tokens.push({ match: [m[3], m[4].replace(/^['"]|['"]$/g, '')] })
    consumed = re.lastIndex
  }
  if (!tokens.length || src.slice(consumed).replace(/\./g, '').trim()) throw new TableError(`Cannot read path "${path}".`)
  return tokens
}

/** Read a value from a result. Errors list what is available so the LLM can correct the path. */
export function resolvePath (obj: unknown, path: string): unknown {
  let cur: any = obj
  for (const t of parsePath(path)) {
    if ('key' in t) {
      if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) throw new TableError(`"${t.key}" in "${path}" does not point into an object.`)
      const k = Object.keys(cur).find(x => x.toLowerCase() === t.key.toLowerCase())
      if (k === undefined) throw new TableError(`"${t.key}" not found in "${path}". Available: ${Object.keys(cur).slice(0, 20).join(', ')}.`)
      cur = cur[k]
    } else if ('index' in t) {
      if (!Array.isArray(cur)) throw new TableError(`[${t.index}] in "${path}" does not point into a list.`)
      if (t.index >= cur.length) throw new TableError(`[${t.index}] in "${path}" is past the end (${cur.length} items).`)
      cur = cur[t.index]
    } else {
      if (!Array.isArray(cur)) throw new TableError(`[${t.match[0]}=…] in "${path}" does not point into a list.`)
      const [k, v] = t.match
      const hit = cur.find((it: any) => it && typeof it === 'object' && Object.keys(it).some(x => x.toLowerCase() === k.toLowerCase() && String(it[x]) === v))
      if (hit === undefined) throw new TableError(`No item with ${k} = ${v} in "${path}" (it may be suppressed).`)
      cur = hit
    }
  }
  if (cur !== null && typeof cur === 'object') throw new TableError(`"${path}" points to ${Array.isArray(cur) ? 'a list' : 'an object'}, not a value. Keys: ${Object.keys(cur).slice(0, 20).join(', ')}.`)
  return cur
}
