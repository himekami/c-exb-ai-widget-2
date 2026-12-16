/** Input checks: where clauses, blocked phrases, personal data in user text, rate limits. */
import { matchesAny } from './fields'

export class GuardError extends Error {
  constructor (message: string) { super(message); this.name = 'GuardError' }
}

const SQL_KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'null', 'like', 'between', 'escape', 'true', 'false',
  'date', 'timestamp', 'interval', 'current_date', 'current_timestamp', 'upper', 'lower', 'extract', 'year', 'month', 'day',
  'cast', 'as', 'char_length', 'substring', 'trim', 'position', 'coalesce', 'abs', 'round', 'floor', 'ceiling', 'mod', 'power',
  'varchar', 'integer', 'float', 'real', 'from', 'for', 'both', 'leading', 'trailing', 'hour', 'minute', 'second', 'concat'])

/**
 * Validate a where clause before it is sent to the feature service.
 * Rejects statement separators and comments, over-long clauses and identifiers that are
 * not known (allowed) fields of the layer.
 */
export function checkWhere (where: string | undefined, allowedFields: string[], maxLength: number): string {
  const w = (where ?? '').trim()
  if (!w) return '1=1'
  if (w.length > maxLength) throw new GuardError(`The filter is too long (max ${maxLength} characters).`)
  if (/;|--|\/\*|\*\//.test(stripLiterals(w))) throw new GuardError('The filter contains characters that are not allowed.')
  const allowed = new Set(allowedFields.map(f => f.toLowerCase()))
  const idents = stripLiterals(w).match(/[A-Za-z_][A-Za-z0-9_.]*/g) ?? []
  for (const id of idents) {
    const lower = id.toLowerCase()
    if (SQL_KEYWORDS.has(lower) || /^G\d+$/.test(id)) continue
    if (!allowed.has(lower)) throw new GuardError(`The filter uses an unknown or restricted field: ${id}.`)
  }
  return w
}

export function stripLiterals (s: string): string {
  return s.replace(/'(?:[^']|'')*'/g, "''")
}

export function containsBlockedPhrase (text: string, phrases: string[]): boolean {
  const lower = text.toLowerCase()
  return phrases.some(p => {
    const t = p.trim().toLowerCase()
    if (!t) return false
    return t.includes('*') ? matchesAny(lower, [`*${t}*`]) : lower.includes(t)
  })
}

export type PiiKind = 'ic_number' | 'phone' | 'email'

/** Detect text that looks like personal data (Malaysian IC numbers, phone numbers, e-mail addresses). */
export function detectPii (text: string): PiiKind[] {
  const found = new Set<PiiKind>()
  if (/\b\d{6}-?\d{2}-?\d{4}\b/.test(text)) found.add('ic_number')
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) found.add('email')
  if (/(?:\+?6?01\d[-\s]?\d{3,4}[-\s]?\d{4})\b|(?:\+?\d{1,3}[-\s]?)?\(?\d{2,4}\)?[-\s]\d{3,4}[-\s]\d{4}\b/.test(text)) found.add('phone')
  return [...found]
}

/** Sliding one-minute window for LLM requests. */
export class RateLimiter {
  private readonly stamps: number[] = []
  constructor (private readonly perMinute: number, private readonly now: () => number = () => Date.now()) {}

  /** Returns seconds to wait, or 0 when a request may go now (and records it). */
  take (): number {
    if (this.perMinute <= 0) return 0
    const t = this.now()
    while (this.stamps.length && t - this.stamps[0] >= 60000) this.stamps.shift()
    if (this.stamps.length >= this.perMinute) return Math.ceil((60000 - (t - this.stamps[0])) / 1000)
    this.stamps.push(t)
    return 0
  }
}
