/** Field classification and deny-list matching. */

export type FieldKind = 'id' | 'numeric' | 'date' | 'category' | 'other'

export interface FieldLike {
  name: string
  alias?: string | null
  type: string
  domain?: { type?: string, codedValues?: Array<{ name: string, code: string | number }> } | null
}

const NUMERIC = new Set(['double', 'single', 'integer', 'small-integer', 'long', 'big-integer',
  'esriFieldTypeDouble', 'esriFieldTypeSingle', 'esriFieldTypeInteger', 'esriFieldTypeSmallInteger', 'esriFieldTypeBigInteger'])
const DATE = new Set(['date', 'date-only', 'timestamp-offset', 'esriFieldTypeDate', 'esriFieldTypeDateOnly', 'esriFieldTypeTimestampOffset'])
const ID = new Set(['oid', 'global-id', 'guid', 'esriFieldTypeOID', 'esriFieldTypeGlobalID', 'esriFieldTypeGUID'])
const TEXT = new Set(['string', 'esriFieldTypeString'])

export function hasCodedDomain (f: FieldLike): boolean {
  return f.domain?.type === 'coded-value' || f.domain?.type === 'codedValue' || Array.isArray(f.domain?.codedValues)
}

export function fieldKind (f: FieldLike): FieldKind {
  if (ID.has(f.type)) return 'id'
  if (hasCodedDomain(f)) return 'category'
  if (NUMERIC.has(f.type)) return 'numeric'
  if (DATE.has(f.type)) return 'date'
  if (TEXT.has(f.type)) return 'category'
  return 'other'
}

export function globToRegExp (pattern: string): RegExp {
  const escaped = pattern.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

export function matchesAny (value: string, patterns: string[]): boolean {
  return patterns.some(p => p.trim() && globToRegExp(p).test(value))
}

export function isFieldDenied (f: FieldLike, patterns: string[]): boolean {
  return matchesAny(f.name, patterns) || (!!f.alias && matchesAny(f.alias, patterns))
}

/** Display label for a raw value, using the coded-value domain when there is one. */
export function domainLabel (f: FieldLike | undefined, value: unknown): unknown {
  if (!f || !hasCodedDomain(f)) return value
  const hit = f.domain?.codedValues?.find(cv => cv.code === value || String(cv.code) === String(value))
  return hit ? hit.name : value
}
