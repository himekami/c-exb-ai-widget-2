/** Small JSON Schema validator for the subset used by the tool definitions. */
import type { JsonSchema } from '../llm/types'

export function validateArgs (schema: JsonSchema, value: unknown, path = 'arguments'): string[] {
  const errors: string[] = []
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type]
  if (types.length && !types.some(t => isType(value, t))) {
    errors.push(`${path} must be ${types.join(' or ')}`)
    return errors
  }
  if (value === null) return errors
  if (schema.enum && !schema.enum.includes(value as any)) errors.push(`${path} must be one of ${schema.enum.join(', ')}`)
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} must be >= ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} must be <= ${schema.maximum}`)
  }
  if (typeof value === 'string' && schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is too long`)
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path} needs at least ${schema.minItems} items`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} allows at most ${schema.maxItems} items`)
    if (schema.items) value.forEach((v, i) => errors.push(...validateArgs(schema.items!, v, `${path}[${i}]`)))
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && (types.includes('object') || schema.properties)) {
    const obj = value as Record<string, unknown>
    for (const req of schema.required ?? []) if (obj[req] === undefined) errors.push(`${path}.${req} is required`)
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k]
      if (sub) { if (v !== undefined) errors.push(...validateArgs(sub, v, `${path}.${k}`)) } else if (schema.additionalProperties === false) errors.push(`${path}.${k} is not allowed`)
    }
  }
  return errors
}

function isType (v: unknown, t: string): boolean {
  switch (t) {
    case 'string': return typeof v === 'string'
    case 'number': return typeof v === 'number' && Number.isFinite(v)
    case 'integer': return typeof v === 'number' && Number.isInteger(v)
    case 'boolean': return typeof v === 'boolean'
    case 'array': return Array.isArray(v)
    case 'object': return !!v && typeof v === 'object' && !Array.isArray(v)
    case 'null': return v === null
    default: return true
  }
}
