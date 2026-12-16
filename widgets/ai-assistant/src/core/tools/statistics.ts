/** Discovery and statistics tools. All computation is local or server-side aggregation. */
import { type ToolDef, ToolFailure } from './types'
import type { JsonSchema } from '../llm/types'
import { type AggStat, type Interval, correlation, describe, group, histogram, r, regression, trend } from '../analysis/stats'
import { defaultBand, fromLocalMetres, giStar, gridCounts, moransI, neighbours, summarise, toLocalMetres, type HotClass } from '../analysis/hotspot'
import type { LayerEntry } from '../data/service'
import { domainLabel } from '../privacy/fields'
import { scatterSample } from '../viz/table'

const LAYER: JsonSchema = { type: 'string', description: 'Layer id from list_layers, e.g. "L1".' }
const WHERE: JsonSchema = { type: 'string', description: 'Optional SQL where clause on the layer fields. Use value codes (e.g. ZONE = \'G3\') for coded fields.', maxLength: 2000 }

function analysable (entry: LayerEntry): string[] {
  return entry.fields.filter(f => f.kind === 'numeric' || f.kind === 'category' || f.kind === 'date').map(f => f.name)
}

export const statisticsTools: ToolDef[] = [
  {
    name: 'list_layers',
    group: 'discovery',
    description: 'List the layers and tables the assistant may use, with field names and kinds (no data values). Also lists map bookmarks.',
    parameters: { type: 'object', properties: {} },
    async run (_args, ctx) {
      const layers = ctx.data.catalog()
      const bookmarks = ctx.map ? ctx.map.bookmarks().map(b => String(b.name)).slice(0, 50) : []
      return { llm: { layers, bookmarks }, summary: `${layers.length} layers` }
    }
  },
  {
    name: 'stats_summary',
    group: 'statistics',
    description: 'Descriptive statistics for fields of a layer: count, nulls, mean, median, standard deviation, quartiles for numbers; most common values (as codes) for categories; date ranges for dates. Loads matching records locally (up to the feature limit).',
    parameters: {
      type: 'object',
      properties: { layer: LAYER, fields: { type: 'array', items: { type: 'string' }, maxItems: 15, description: 'Fields to describe; omit for all analysable fields (max 15).' }, where: WHERE },
      required: ['layer']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const fields: string[] = args.fields?.length ? args.fields : analysable(entry).slice(0, 15)
      const ds = await ctx.data.load(entry, fields, where, { signal: ctx.signal })
      const out = describe(ds, fields, ctx.policy, ctx.masker)
      return { llm: { layer: entry.id, ...out }, summary: `${entry.title}: ${ds.rows.length} records, ${fields.length} fields` }
    }
  },
  {
    name: 'stats_group',
    group: 'statistics',
    description: 'Group records by 1-3 fields and compute aggregates per group (count, sum, mean, median, std; min/max if allowed). Small groups are suppressed. Category values come back as codes.',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        group_by: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 },
        aggregates: {
          type: 'array',
          maxItems: 6,
          items: { type: 'object', properties: { field: { type: 'string' }, stat: { type: 'string', enum: ['count', 'sum', 'mean', 'median', 'std', 'min', 'max'] } }, required: ['stat'] }
        },
        sort_by: { type: 'string', description: '"count" or an output column such as "mean_AREA".' },
        order: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        where: WHERE
      },
      required: ['layer', 'group_by']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const aggs: Array<{ field?: string, stat: AggStat }> = args.aggregates ?? []
      const fields = [...args.group_by, ...aggs.filter(a => a.field).map(a => a.field as string)]
      const ds = await ctx.data.load(entry, fields, where, { signal: ctx.signal })
      const out = group(ds, args.group_by, aggs, { sortBy: args.sort_by, order: args.order, limit: args.limit }, ctx.policy, ctx.masker)
      return { llm: { layer: entry.id, ...out }, summary: `${entry.title} grouped by ${args.group_by.join(', ')}: ${out.total_groups as number} groups` }
    }
  },
  {
    name: 'stats_histogram',
    group: 'statistics',
    description: 'Distribution of a numeric field in bins (equal interval, quantile or natural breaks).',
    parameters: {
      type: 'object',
      properties: { layer: LAYER, field: { type: 'string' }, bins: { type: 'integer', minimum: 2, maximum: 30 }, method: { type: 'string', enum: ['equal', 'quantile', 'natural'] }, where: WHERE },
      required: ['layer', 'field']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const ds = await ctx.data.load(entry, [args.field], where, { signal: ctx.signal })
      const out = histogram(ds, args.field, args.bins ?? 10, args.method ?? 'equal', ctx.policy)
      return { llm: { layer: entry.id, ...out }, summary: `Histogram of ${out.field as string} (${out.n as number} values)` }
    }
  },
  {
    name: 'stats_correlation',
    group: 'statistics',
    description: 'Pairwise correlation (Pearson or Spearman) between 2-8 numeric fields, with p-values.',
    parameters: {
      type: 'object',
      properties: { layer: LAYER, fields: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 8 }, method: { type: 'string', enum: ['pearson', 'spearman'] }, where: WHERE },
      required: ['layer', 'fields']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const ds = await ctx.data.load(entry, args.fields, where, { signal: ctx.signal })
      const out = correlation(ds, args.fields, args.method ?? 'pearson', ctx.policy)
      const names = (args.fields as string[]).map(f => ctx.data.field(entry, f).name)
      return { llm: { layer: entry.id, ...out }, summary: `${(out.method as string)} correlation of ${args.fields.length} fields`, data: { sample: scatterSample(ds.rows, names) } }
    }
  },
  {
    name: 'stats_regression',
    group: 'statistics',
    description: 'Ordinary least squares regression of a numeric field on 1-6 numeric explanatory fields. Returns coefficients, standard errors, p-values, R-squared and the F test.',
    parameters: {
      type: 'object',
      properties: { layer: LAYER, dependent: { type: 'string' }, explanatory: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 }, where: WHERE },
      required: ['layer', 'dependent', 'explanatory']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const ds = await ctx.data.load(entry, [args.dependent, ...args.explanatory], where, { signal: ctx.signal })
      const out = regression(ds, args.dependent, args.explanatory, ctx.policy)
      const names = [args.dependent, ...args.explanatory].map((f: string) => ctx.data.field(entry, f).name)
      return { llm: { layer: entry.id, ...out }, summary: `Regression of ${out.dependent as string}: R² ${String(out.r2)}`, data: { sample: scatterSample(ds.rows, names) } }
    }
  },
  {
    name: 'stats_trend',
    group: 'statistics',
    description: 'Change over time: buckets records by a date field (year, quarter, month, week or day), computes count, sum or mean per period, and tests for a trend.',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        date_field: { type: 'string', description: 'Date field; defaults to the layer time field.' },
        interval: { type: 'string', enum: ['year', 'quarter', 'month', 'week', 'day'] },
        value_field: { type: 'string' },
        stat: { type: 'string', enum: ['count', 'sum', 'mean'] },
        where: WHERE
      },
      required: ['layer', 'interval']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const dateField = args.date_field ?? entry.timeField
      if (!dateField) throw new ToolFailure('Give date_field; this layer has no time field.')
      const where = ctx.data.prepareWhere(entry, args.where)
      const stat = args.stat ?? 'count'
      const ds = await ctx.data.load(entry, [dateField, ...(args.value_field ? [args.value_field] : [])], where, { signal: ctx.signal })
      const { full_series: series, ...out } = trend(ds, dateField, args.interval as Interval, args.value_field, stat, ctx.policy)
      const t = out.trend as Record<string, unknown>
      return { llm: { layer: entry.id, ...out }, summary: `${stat} per ${args.interval as string}: ${String(t.direction ?? t.note)}`, data: { series } }
    }
  },
  {
    name: 'stats_server',
    group: 'statistics',
    description: 'Server-side aggregation by the feature service (outStatistics), for layers too large to load. Group by up to 2 fields; statistics count, sum, avg, stddev (min/max if allowed). Small groups are suppressed; category values come back as codes.',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        group_by: { type: 'array', items: { type: 'string' }, maxItems: 2 },
        statistics: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: { type: 'object', properties: { field: { type: 'string' }, stat: { type: 'string', enum: ['count', 'sum', 'avg', 'stddev', 'min', 'max'] } }, required: ['field', 'stat'] }
        },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        where: WHERE
      },
      required: ['layer', 'statistics']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      const where = ctx.data.prepareWhere(entry, args.where)
      const groupBy: string[] = (args.group_by ?? []).map((g: string) => ctx.data.field(entry, g).name)
      const stats = (args.statistics as Array<{ field: string, stat: string }>).map((s) => {
        if ((s.stat === 'min' || s.stat === 'max') && !ctx.guard.allowExtremes) throw new ToolFailure('min and max are disabled by the guardrails.')
        const f = ctx.data.field(entry, s.field)
        if (s.stat !== 'count' && f.kind !== 'numeric') throw new ToolFailure(`${f.name} is not numeric.`)
        return { field: f.name, stat: s.stat, alias: `${s.stat}_${f.name}`.slice(0, 60) }
      })
      stats.push({ field: entry.objectIdField, stat: 'count', alias: 'n__' })
      const raw = await ctx.data.serverStats(entry, groupBy, stats, where)
      const k = ctx.policy.minGroupSize
      let suppressed = 0
      const rows: Array<Record<string, unknown>> = []
      for (const row of raw) {
        const n = Number(findCi(row, 'n__') ?? 0)
        if (groupBy.length && n < k) { suppressed++; continue }
        const out: Record<string, unknown> = {}
        for (const g of groupBy) {
          const f = ctx.data.field(entry, g)
          const v = findCi(row, g)
          out[g] = v === null || v === undefined || v === '' ? 'NULL' : f.masked ? ctx.masker.code(entry.id, f.name, v, domainLabel(f, v)) : v
        }
        out.count = n
        for (const s of stats.slice(0, -1)) {
          const v = findCi(row, s.alias)
          out[s.alias] = typeof v === 'number' ? r(v) : v ?? null
        }
        rows.push(out)
      }
      rows.sort((a, b) => (b.count as number) - (a.count as number))
      const limit = Math.min(50, args.limit ?? 20)
      if (!groupBy.length && rows.length && (rows[0].count as number) < k) {
        return { llm: { layer: entry.id, note: `Fewer than ${k} records match; results suppressed.` }, summary: 'Suppressed (too few records)' }
      }
      return {
        llm: { layer: entry.id, groups: rows.slice(0, limit), total_groups: rows.length + suppressed, suppressed_groups: suppressed, min_group_size: k },
        summary: `${entry.title}: server statistics, ${rows.length} groups`
      }
    }
  },
  {
    name: 'stats_spatial_summary',
    group: 'statistics',
    description: 'Count records (and optionally the mean of a numeric field) inside the current map extent, or within a distance of a point, compared with the whole layer.',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        area: { type: 'string', enum: ['view_extent', 'near_point'] },
        longitude: { type: 'number', minimum: -180, maximum: 180 },
        latitude: { type: 'number', minimum: -90, maximum: 90 },
        distance_m: { type: 'number', minimum: 1, maximum: 500000 },
        field: { type: 'string', description: 'Optional numeric field to average.' },
        where: WHERE
      },
      required: ['layer', 'area']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      if (entry.isTable) throw new ToolFailure(`${entry.title} has no geometry.`)
      const where = ctx.data.prepareWhere(entry, args.where)
      let spatial: Record<string, unknown>
      if (args.area === 'view_extent') {
        if (!ctx.map?.viewExtent()) throw new ToolFailure('No map view is connected.')
        spatial = { geometry: ctx.map.viewExtent(), spatialRelationship: 'intersects' }
      } else {
        if (typeof args.longitude !== 'number' || typeof args.latitude !== 'number' || typeof args.distance_m !== 'number') throw new ToolFailure('near_point needs longitude, latitude and distance_m.')
        spatial = { geometry: { type: 'point', longitude: args.longitude, latitude: args.latitude, spatialReference: { wkid: 4326 } }, distance: args.distance_m, units: 'meters', spatialRelationship: 'intersects' }
      }
      const inside = await ctx.data.count(entry, where, spatial)
      const total = await ctx.data.count(entry, where)
      const out: Record<string, unknown> = { layer: entry.id, area: args.area, inside, total, share_pct: total ? r(inside / total * 100) : null }
      if (args.field) {
        const f = ctx.data.field(entry, args.field)
        if (f.kind !== 'numeric') throw new ToolFailure(`${f.name} is not numeric.`)
        const stat = [{ field: f.name, stat: 'avg', alias: 'avg_v' }]
        const [a] = await ctx.data.serverStats(entry, [], stat, where, spatial)
        const [b] = await ctx.data.serverStats(entry, [], stat, where)
        out.mean_inside = inside >= ctx.policy.minGroupSize ? r(Number(findCi(a ?? {}, 'avg_v'))) : null
        out.mean_overall = total >= ctx.policy.minGroupSize ? r(Number(findCi(b ?? {}, 'avg_v'))) : null
      }
      return { llm: out, summary: `${inside} of ${total} records in the area` }
    }
  },
  {
    name: 'stats_hotspot',
    group: 'statistics',
    description: 'Hot spot analysis (Getis-Ord Gi*) with global Moran\'s I. With a numeric field, finds clusters of high/low values; without one, counts features in grid cells and finds clusters of high/low density. Draws the result on the map; returns only class counts.',
    parameters: {
      type: 'object',
      properties: {
        layer: LAYER,
        field: { type: 'string', description: 'Numeric field. Omit for point density (counts).' },
        distance_m: { type: 'number', minimum: 1, description: 'Neighbourhood distance in metres (value mode). Default: every feature gets at least one neighbour.' },
        cell_size_m: { type: 'number', minimum: 1, description: 'Grid cell size in metres (count mode). Default: about 30 cells across.' },
        where: WHERE
      },
      required: ['layer']
    },
    async run (args, ctx) {
      const entry = ctx.data.getLayer(args.layer)
      if (entry.isTable) throw new ToolFailure(`${entry.title} has no geometry.`)
      const where = ctx.data.prepareWhere(entry, args.where)
      const fields = args.field ? [args.field] : []
      if (args.field && ctx.data.field(entry, args.field).kind !== 'numeric') throw new ToolFailure(`${String(args.field)} is not numeric.`)
      const ds = await ctx.data.load(entry, fields, where, { geometry: true, signal: ctx.signal })
      const pts: Array<[number, number]> = []
      const vals: number[] = []
      ds.points!.forEach((p, i) => {
        if (!p) return
        if (args.field) {
          const v = ds.rows[i][ds.fields[0].name]
          if (typeof v !== 'number' || !Number.isFinite(v)) return
          vals.push(v)
        }
        pts.push(p)
      })
      if (pts.length < 30) throw new ToolFailure(`Hot spot analysis needs at least 30 located features; ${pts.length} found.`)
      const { xy, lat0, lon0 } = toLocalMetres(pts)
      let cls: HotClass[]
      let llm: Record<string, unknown>
      const features: Array<{ ring?: Array<[number, number]>, point?: [number, number], cls: HotClass }> = []
      if (args.field) {
        const band = args.distance_m ?? defaultBand(xy)
        const nb = neighbours(xy, band)
        const gi = giStar(vals, nb, band)
        const mi = moransI(vals, nb)
        cls = gi.cls
        pts.forEach((p, i) => features.push({ point: p, cls: cls[i] }))
        llm = { mode: 'value', field: ds.fields[0].name, n: vals.length, distance_band_m: r(band), neighbours: { min: gi.neighbours.min, mean: r(gi.neighbours.mean), max: gi.neighbours.max }, morans_i: { I: r(mi.I), expected: r(mi.expected), z: r(mi.z), p: r(mi.p) } }
        if (gi.neighbours.min === 0) llm.warning = 'Some features have no neighbours within the band.'
      } else {
        const grid = gridCounts(xy, args.cell_size_m)
        const cells = grid.cells
        const cxy = cells.map(c => [c.cx, c.cy] as [number, number])
        const band = grid.size * 1.5
        const nb = neighbours(cxy, band)
        const counts = cells.map(c => c.count)
        const gi = giStar(counts, nb, band)
        const mi = moransI(counts, nb)
        cls = gi.cls
        cells.forEach((c, i) => {
          if (cls[i] === 'ns') return
          const h = grid.size / 2
          const ring = [[c.cx - h, c.cy - h], [c.cx - h, c.cy + h], [c.cx + h, c.cy + h], [c.cx + h, c.cy - h], [c.cx - h, c.cy - h]]
            .map(([x, y]) => fromLocalMetres(x, y, lat0, lon0))
          features.push({ ring, cls: cls[i] })
        })
        llm = { mode: 'count', n_features: pts.length, cells: cells.length, cell_size_m: r(grid.size), morans_i: { I: r(mi.I), expected: r(mi.expected), z: r(mi.z), p: r(mi.p) } }
      }
      const classes = summarise(cls)
      llm = { layer: entry.id, ...llm, classes, units: args.field ? 'features' : 'grid cells' }
      ctx.map?.showHotspots(features, `Hot spots: ${entry.title}`)
      llm.drawn_on_map = !!ctx.map
      const hot = classes.hot99 + classes.hot95 + classes.hot90
      const cold = classes.cold99 + classes.cold95 + classes.cold90
      return { llm, summary: `Hot spots in ${entry.title}: ${hot} hot, ${cold} cold ${String(llm.units)}`, data: { classes } }
    }
  }
]

function findCi (row: Record<string, unknown>, name: string): unknown {
  if (name in row) return row[name]
  const k = Object.keys(row).find(x => x.toLowerCase() === name.toLowerCase())
  return k ? row[k] : undefined
}
