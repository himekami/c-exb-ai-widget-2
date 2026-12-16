/**
 * Category masking: real category values never go to the LLM. Each distinct value of a
 * (layer, field) pair gets a session-wide code (G1, G2, ...). The LLM reasons with codes;
 * the widget turns codes back into real values for display and for queries.
 */

export interface MaskEntry {
  code: string
  layerId: string
  field: string
  /** The raw stored value (used in queries). */
  value: string | number
  /** What users see (coded-value domain name or the value itself). */
  label: string
}

const CODE_RE = /\bG(\d+)\b/g

export class CategoryMasker {
  private readonly byKey = new Map<string, MaskEntry>()
  private readonly byCode = new Map<string, MaskEntry>()
  private next = 1
  private textIndex: { re: RegExp, map: Map<string, MaskEntry> } | null = null

  private key (layerId: string, field: string, value: string | number): string {
    return `${layerId}\u0000${field.toLowerCase()}\u0000${typeof value}\u0000${String(value)}`
  }

  /** Code for a value. null/undefined/empty stay as the literal "NULL". */
  code (layerId: string, field: string, value: unknown, label?: unknown): string {
    if (value === null || value === undefined || value === '') return 'NULL'
    const v: string | number = typeof value === 'number' ? value : String(value)
    const k = this.key(layerId, field, v)
    let e = this.byKey.get(k)
    if (!e) {
      e = { code: `G${this.next++}`, layerId, field, value: v, label: label === undefined || label === null ? String(v) : String(label) }
      this.byKey.set(k, e)
      this.byCode.set(e.code, e)
      this.textIndex = null
    }
    return e.code
  }

  entry (code: string): MaskEntry | undefined {
    return this.byCode.get(code)
  }

  get size (): number { return this.byCode.size }

  /** Replace codes in LLM text with the real labels, for display only. */
  unmaskText (text: string): string {
    if (!text) return text
    return text.replace(CODE_RE, (m) => this.byCode.get(m)?.label ?? m)
  }

  /** Deep-unmask any strings inside a value (for display of tool arguments and results). */
  unmaskDeep<T> (value: T): T {
    if (typeof value === 'string') return this.unmaskText(value) as any
    if (Array.isArray(value)) return value.map(v => this.unmaskDeep(v)) as any
    if (value && typeof value === 'object') {
      const out: any = {}
      for (const [k, v] of Object.entries(value)) out[k] = this.unmaskDeep(v)
      return out
    }
    return value
  }

  /**
   * Replace real category values (and their labels) in outgoing text with codes.
   * Used on user messages and as a final check on every tool result.
   * Values shorter than 3 characters are skipped to avoid replacing ordinary words.
   */
  maskText (text: string): string {
    if (!text || this.byCode.size === 0) return text
    const idx = this.buildTextIndex()
    if (!idx) return text
    return text.replace(idx.re, (m) => idx.map.get(m.toLowerCase())?.code ?? m)
  }

  private buildTextIndex (): { re: RegExp, map: Map<string, MaskEntry> } | null {
    if (this.textIndex) return this.textIndex
    const map = new Map<string, MaskEntry>()
    for (const e of this.byCode.values()) {
      for (const s of new Set([String(e.value), e.label])) {
        const t = s.trim()
        if (t.length < 3 || /^\d+(\.\d+)?$/.test(t)) continue // numbers are not masked in free text
        if (!map.has(t.toLowerCase())) map.set(t.toLowerCase(), e)
      }
    }
    if (!map.size) return null
    const terms = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRe)
    // Word-ish boundaries that also work for non-ASCII letters.
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${terms.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    this.textIndex = { re, map }
    return this.textIndex
  }

  /**
   * Turn codes in a where clause written by the LLM back into SQL literals of the real values.
   * Accepts 'G12' (quoted) and G12 (bare). Codes from another layer are rejected.
   */
  unmaskWhere (where: string, layerId: string): string {
    const replace = (code: string): string => {
      const e = this.byCode.get(code)
      if (!e) throw new Error(`Unknown value code ${code}.`)
      if (e.layerId !== layerId) throw new Error(`Value code ${code} belongs to another layer.`)
      return typeof e.value === 'number' ? String(e.value) : `'${String(e.value).replace(/'/g, "''")}'`
    }
    return where
      .replace(/'(G\d+)'/g, (_m, c: string) => replace(c))
      .replace(/(?<!['\w])(G\d+)(?![\w'])/g, (_m, c: string) => replace(c))
  }

  /** Real value for a code passed as a tool argument (e.g. a category to highlight). */
  valueFor (codeOrValue: unknown, layerId: string, field: string): unknown {
    if (typeof codeOrValue !== 'string' || !/^G\d+$/.test(codeOrValue)) return codeOrValue
    const e = this.byCode.get(codeOrValue)
    if (!e || e.layerId !== layerId || e.field.toLowerCase() !== field.toLowerCase()) throw new Error(`Value code ${codeOrValue} does not belong to ${field}.`)
    return e.value
  }
}

function escapeRe (s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
