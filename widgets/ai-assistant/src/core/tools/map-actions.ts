/** Map action tools. They change only the map view in the browser, never the services. */
import { ckmeans, quantileSorted } from 'simple-statistics'
import { type ToolDef, type ToolContext, ToolFailure } from './types'
import type { JsonSchema } from '../llm/types'
import type { LayerEntry } from '../data/service'
import { numbers } from '../analysis/stats'
import { domainLabel } from '../privacy/fields'

const LAYER: JsonSchema = { type: 'string', description: 'Layer id from list_layers, e.g. "L1".' }
const WHERE: JsonSchema = { type: 'string', description: 'SQL where clause; use value codes for coded fields.', maxLength: 2000 }
const MAX_IDS = 5000

export const RAMPS: Record<string, string[]> = {
  reds: ['#fee5d9', '#fcae91', '#fb6a4a', '#de2d26', '#a50f15', '#67000d', '#3b0008'],
  blues: ['#eff3ff', '#bdd7e7', '#6baed6', '#3182bd', '#08519c', '#08306b', '#041a3d'],
  greens: ['#edf8e9', '#bae4b3', '#74c476', '#31a354', '#006d2c', '#00441b', '#002910'],
  oranges: ['#feedde', '#fdbe85', '#fd8d3c', '#e6550d', '#a63603', '#7f2704', '#4d1702'],
  purples: ['#f2f0f7', '#cbc9e2', '#9e9ac8', '#756bb1', '#54278f', '#3f007d', '#25004a'],
  viridis: ['#fde725', '#90d743', '#35b779', '#21918c', '#31688e', '#443983', '#440154'],
  diverging: ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b']
}

const CATEGORY_COLORS = ['#1b9e77', '#d95f02', '#7570b3', '#e7298a', '#66a61e', '#e6ab02', '#a6761d', '#1f78b4', '#b2df8a', '#fb9a99']

function needMap (ctx: ToolContext): NonNullable<ToolContext['map']> {
  if (!ctx.map) throw new ToolFailure('No map is connected to the assistant.')
  return ctx.map
}

async function objectIdsFor (entry: LayerEntry, where: string): Promise<number[]> {
  const layer: any = entry.layer
  if (typeof layer.queryObjectIds !== 'function') throw new ToolFailure(`${entry.title} does not support selection.`)
  const ids: number[] = await layer.queryObjectIds({ where })
  if (ids.length > MAX_IDS) throw new ToolFailure(`${ids.length} features match; narrow the filter to at most ${MAX_IDS}.`)
  return ids
}

export function symbolFor (geometryType: string | null, color: string): any {
  switch (geometryType) {
    case 'point':
    case 'multipoint':
      return { type: 'simple-marker', size: 7, color, outline: { color: [255, 255, 255, 0.7], width: 0.5 } }
    case 'polyline':
      return { type: 'simple-line', width: 2, color }
    default:
      return { type: 'simple-fill', color, outline: { color: [255, 255, 255, 0.5], width: 0.5 } }
  }
}

export function pickColors (ramp: string, n: number): string[] {
  const base = RAMPS[ramp] ?? RAMPS.blues
  if (n >= base.length) return base.slice()
  return Array.from({ length: n }, (_, i) => base[Math.round(i * (base.length - 1) / Math.max(1, n - 1))])
}

export const mapTools: ToolDef[] = [
  {
    name: 'zoom_to',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Zoom the map to the features of a layer that match an optional filter.',
    parameters: { type: 'object', properties: { layer: LAYER, where: WHERE }, required: ['layer'] },
    async run (args, ctx) {
      const map = needMap(ctx)
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const n = await map.zoomTo(entry, where)
      return { llm: { zoomed: n > 0, features: n }, summary: n ? `Zoomed to ${n} features in ${entry.title}` : 'No matching features' }
    }
  },
  {
    name: 'go_to_bookmark',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Go to a map bookmark by name (names are listed by list_layers).',
    parameters: { type: 'object', properties: { name: { type: 'string', maxLength: 200 } }, required: ['name'] },
    async run (args, ctx) {
      const ok = await needMap(ctx).goToBookmark(String(args.name))
      if (!ok) throw new ToolFailure(`No bookmark named "${String(args.name)}".`)
      return { llm: { ok: true }, summary: `Went to bookmark ${String(args.name)}` }
    }
  },
  {
    name: 'set_layer_visibility',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Show or hide a layer.',
    parameters: { type: 'object', properties: { layer: LAYER, visible: { type: 'boolean' } }, required: ['layer', 'visible'] },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      needMap(ctx).setVisibility(entry, !!args.visible)
      return { llm: { ok: true }, summary: `${args.visible ? 'Showed' : 'Hid'} ${entry.title}` }
    }
  },
  {
    name: 'set_layer_opacity',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Set layer opacity between 0 (transparent) and 1 (opaque).',
    parameters: { type: 'object', properties: { layer: LAYER, opacity: { type: 'number', minimum: 0, maximum: 1 } }, required: ['layer', 'opacity'] },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      needMap(ctx).setOpacity(entry, args.opacity)
      return { llm: { ok: true }, summary: `Set ${entry.title} opacity to ${String(args.opacity)}` }
    }
  },
  {
    name: 'filter_layer',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Show only the features that match a where clause (display filter). Pass an empty where to clear the filter.',
    parameters: { type: 'object', properties: { layer: LAYER, where: WHERE }, required: ['layer'] },
    async run (args, ctx) {
      const map = needMap(ctx)
      const entry = ctx.data.getLayer(args.layer)
      const clear = !args.where || !String(args.where).trim()
      const where = clear ? null : ctx.data.prepareWhere(entry, args.where)
      await map.filter(entry, where)
      const shown = where ? await ctx.data.count(entry, where) : null
      return { llm: clear ? { cleared: true } : { filtered: true, features_shown: shown }, summary: clear ? `Cleared filter on ${entry.title}` : `Filtered ${entry.title}: ${String(shown)} features` }
    }
  },
  {
    name: 'highlight_features',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Highlight features that match a where clause.',
    parameters: { type: 'object', properties: { layer: LAYER, where: WHERE }, required: ['layer', 'where'] },
    async run (args, ctx) {
      const map = needMap(ctx)
      const entry = ctx.data.getLayer(args.layer)
      const ids = await objectIdsFor(entry, ctx.data.prepareWhere(entry, args.where))
      await map.highlight(entry, ids)
      return { llm: { highlighted: ids.length }, summary: `Highlighted ${ids.length} features in ${entry.title}` }
    }
  },
  {
    name: 'select_features',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Select features that match a where clause. The selection is shared with other widgets in the app (tables, charts, lists).',
    parameters: { type: 'object', properties: { layer: LAYER, where: WHERE }, required: ['layer', 'where'] },
    async run (args, ctx) {
      const map = needMap(ctx)
      const entry = ctx.data.getLayer(args.layer)
      const ids = await objectIdsFor(entry, ctx.data.prepareWhere(entry, args.where))
      const shared = await map.select(entry, ids)
      return { llm: { selected: ids.length, shared_with_widgets: shared }, summary: `Selected ${ids.length} features in ${entry.title}` }
    }
  },
  {
    name: 'set_renderer',
    group: 'map',
    needsMap: true,
    mutatesMap: true,
    description: 'Restyle a layer: class_breaks (colour by a numeric field), unique_values (colour by category), heatmap (point density, points only) or simple (one colour).',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        style: { type: 'string', enum: ['class_breaks', 'unique_values', 'heatmap', 'simple'] },
        field: { type: 'string' },
        classes: { type: 'integer', minimum: 2, maximum: 7 },
        method: { type: 'string', enum: ['quantile', 'equal', 'natural'] },
        ramp: { type: 'string', enum: Object.keys(RAMPS) },
        color: { type: 'string', description: 'Hex colour for simple style, e.g. #3182bd.', maxLength: 9 }
      },
      required: ['layer', 'style']
    },
    async run (args, ctx) {
      const map = needMap(ctx)
      const entry = ctx.data.getLayer(args.layer)
      if (entry.isTable) throw new ToolFailure(`${entry.title} is a table.`)
      const renderer = await buildRenderer(entry, args, ctx)
      map.setRenderer(entry, renderer.renderer)
      return { llm: { ok: true, ...renderer.info }, summary: `Restyled ${entry.title} (${String(args.style)})` }
    }
  },
  {
    name: 'reset_map',
    group: 'map',
    needsMap: true,
    description: 'Undo every map change made by the assistant (filters, styles, visibility, highlights, results).',
    parameters: { type: 'object', properties: {} },
    async run (_args, ctx) {
      await needMap(ctx).reset()
      return { llm: { ok: true }, summary: 'Map reset' }
    }
  }
]

async function buildRenderer (entry: LayerEntry, args: Record<string, any>, ctx: ToolContext): Promise<{ renderer: any, info: Record<string, unknown> }> {
  const geom = entry.geometryType
  const style = args.style as string
  if (style === 'simple') {
    const color = /^#[0-9a-f]{6}$/i.test(args.color ?? '') ? args.color : '#3182bd'
    return { renderer: { type: 'simple', symbol: symbolFor(geom, color) }, info: { style } }
  }
  if (style === 'heatmap') {
    if (geom !== 'point' && geom !== 'multipoint') throw new ToolFailure('Heat maps need a point layer.')
    const colors = pickColors(args.ramp ?? 'reds', 5)
    const colorStops = [{ ratio: 0, color: 'rgba(255,255,255,0)' }, ...colors.map((c, i) => ({ ratio: 0.2 + 0.8 * i / (colors.length - 1), color: c }))]
    const field = args.field ? ctx.data.field(entry, args.field) : undefined
    if (field && field.kind !== 'numeric') throw new ToolFailure(`${field.name} is not numeric.`)
    return { renderer: { type: 'heatmap', ...(field ? { field: field.name } : {}), colorStops, radius: 15, maxDensity: 0.04, minDensity: 0 }, info: { style } }
  }
  if (!args.field) throw new ToolFailure(`${style} needs a field.`)
  const field = ctx.data.field(entry, args.field)
  if (style === 'class_breaks') {
    if (field.kind !== 'numeric') throw new ToolFailure(`${field.name} is not numeric.`)
    const ds = await ctx.data.load(entry, [field.name], '1=1', { signal: ctx.signal })
    const xs = numbers(ds, field.name).sort((a, b) => a - b)
    if (xs.length < 2) throw new ToolFailure('Too few values to classify.')
    const k = Math.min(args.classes ?? 5, new Set(xs).size)
    let edges: number[]
    if (args.method === 'equal') edges = Array.from({ length: k + 1 }, (_, i) => xs[0] + (xs[xs.length - 1] - xs[0]) * i / k)
    else if (args.method === 'natural') { const cl = ckmeans(xs, k); edges = [cl[0][0], ...cl.map(c => c[c.length - 1])] } else edges = Array.from({ length: k + 1 }, (_, i) => quantileSorted(xs, i / k))
    edges = [...new Set(edges)]
    const colors = pickColors(args.ramp ?? 'blues', edges.length - 1)
    const classBreakInfos = colors.map((c, i) => ({ minValue: edges[i], maxValue: edges[i + 1], symbol: symbolFor(geom, c), label: `${fmt(edges[i])} – ${fmt(edges[i + 1])}` }))
    // The renderer (with real break values) stays in the browser; the LLM only learns the class count.
    return { renderer: { type: 'class-breaks', field: field.name, classBreakInfos }, info: { style, classes: classBreakInfos.length } }
  }
  if (field.kind !== 'category' && field.kind !== 'numeric') throw new ToolFailure(`${field.name} cannot be used for unique values.`)
  const ds = await ctx.data.load(entry, [field.name], '1=1', { signal: ctx.signal })
  const counts = new Map<unknown, number>()
  for (const row of ds.rows) {
    const v = row[field.name]
    if (v === null || v === undefined || v === '') continue
    counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, CATEGORY_COLORS.length)
  const uniqueValueInfos = top.map(([v], i) => ({ value: v, label: String(domainLabel(field, v)), symbol: symbolFor(geom, CATEGORY_COLORS[i]) }))
  return {
    renderer: { type: 'unique-value', field: field.name, uniqueValueInfos, defaultSymbol: symbolFor(geom, '#bdbdbd'), defaultLabel: 'Other' },
    info: { style, categories_coloured: uniqueValueInfos.length, other_categories: Math.max(0, counts.size - uniqueValueInfos.length) }
  }
}

function fmt (x: number): string {
  return Math.abs(x) >= 1000 ? Math.round(x).toLocaleString() : Number(x.toPrecision(4)).toString()
}
