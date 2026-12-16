/**
 * A tiny SVG node tree. Charts are built as plain data so the same tree can be
 * rendered by React (display) or serialised to a string (SVG/PNG export) without
 * ever building markup from unescaped text.
 */
export type SvgAttrs = Record<string, string | number | undefined>

export interface SvgNode {
  tag: string
  attrs: SvgAttrs
  children: Array<SvgNode | string>
}

export function h (tag: string, attrs: SvgAttrs = {}, ...children: Array<SvgNode | string | null | undefined | false | Array<SvgNode | string>>): SvgNode {
  const out: Array<SvgNode | string> = []
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    if (Array.isArray(c)) out.push(...c)
    else out.push(c)
  }
  return { tag, attrs, children: out }
}

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeXml (s: string): string {
  return s.replace(/[&<>"']/g, c => ENT[c])
}

const SAFE_TAG = /^[a-zA-Z][a-zA-Z0-9]*$/
const SAFE_ATTR = /^[a-zA-Z_:][a-zA-Z0-9_:.-]*$/

/** Serialise a node tree. Tag and attribute names are checked; text and values are escaped. */
export function toSvgString (node: SvgNode | string): string {
  if (typeof node === 'string') return escapeXml(node)
  if (!SAFE_TAG.test(node.tag)) throw new Error(`Bad tag ${node.tag}`)
  let attrs = ''
  for (const [k, v] of Object.entries(node.attrs)) {
    if (v === undefined) continue
    if (!SAFE_ATTR.test(k) || /^on/i.test(k)) throw new Error(`Bad attribute ${k}`)
    attrs += ` ${k}="${escapeXml(String(v))}"`
  }
  if (!node.children.length) return `<${node.tag}${attrs}/>`
  return `<${node.tag}${attrs}>${node.children.map(toSvgString).join('')}</${node.tag}>`
}

/** Plain text of a node tree (used for accessible names in tests and exports). */
export function textOf (node: SvgNode | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join(' ')
}
