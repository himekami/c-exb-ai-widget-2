/**
 * Data access through the ArcGIS Maps SDK layer objects. Every read is a REST query to the
 * feature service (queryFeatures / queryFeatureCount / queryObjectIds / outStatistics).
 * Nothing is written back to the services.
 */
import type { GuardrailSettings } from '../settings'
import { type FieldKind, type FieldLike, domainLabel, fieldKind, isFieldDenied, matchesAny } from '../privacy/fields'
import type { CategoryMasker } from '../privacy/masker'
import { GuardError, checkWhere } from '../privacy/guard'

/** The subset of the Maps SDK FeatureLayer API that the widget uses. */
export interface QueryableLayer {
  id: string
  title?: string | null
  type: string
  geometryType?: string | null
  objectIdField?: string
  fields?: FieldLike[] | null
  capabilities?: { query?: { supportsPagination?: boolean, maxRecordCount?: number, supportsStatistics?: boolean } } | null
  sourceJSON?: { maxRecordCount?: number } | null
  timeInfo?: { startField?: string | null, fullTimeExtent?: { start?: Date | null, end?: Date | null } | null } | null
  load?: () => Promise<unknown>
  queryFeatures: (q: any) => Promise<{ features: Array<{ attributes: Record<string, unknown>, geometry?: any }>, exceededTransferLimit?: boolean }>
  queryFeatureCount: (q: any) => Promise<number>
  queryObjectIds?: (q: any) => Promise<number[]>
  queryExtent?: (q: any) => Promise<{ count: number, extent: any }>
}

export interface FieldInfo extends FieldLike {
  kind: FieldKind
  /** Values are replaced with codes before they reach the LLM. */
  masked: boolean
}

export interface LayerEntry {
  /** Short id used with the LLM (L1, L2, ...). */
  id: string
  title: string
  layer: QueryableLayer
  geometryType: string | null
  objectIdField: string
  fields: FieldInfo[]
  timeField: string | null
  isTable: boolean
}

export interface Dataset {
  key: string
  layerId: string
  where: string
  fields: FieldInfo[]
  rows: Array<Record<string, unknown>>
  objectIds: number[]
  /** [lon, lat] per row (null when the row has no geometry); only when geometry was requested. */
  points: Array<[number, number] | null> | null
}

export class DataError extends Error {
  constructor (message: string) { super(message); this.name = 'DataError' }
}

export class DataService {
  private readonly entries: LayerEntry[] = []
  private readonly cache = new Map<string, Dataset>()

  constructor (
    layers: QueryableLayer[],
    private readonly guard: GuardrailSettings,
    private readonly masker: CategoryMasker
  ) {
    let n = 1
    for (const layer of layers) {
      const title = String(layer.title ?? layer.id)
      if (guard.allowedLayers.length && !matchesAny(title, guard.allowedLayers) && !matchesAny(layer.id, guard.allowedLayers)) continue
      const fields: FieldInfo[] = (layer.fields ?? [])
        .filter(f => !isFieldDenied(f, guard.deniedFields))
        .map(f => {
          const kind = fieldKind(f)
          return { ...f, kind, masked: kind === 'category' && !matchesAny(f.name, guard.unmaskedFields) }
        })
      const oid = layer.objectIdField ?? (layer.fields ?? []).find(f => fieldKind(f) === 'id' && /oid/i.test(f.type))?.name ?? 'OBJECTID'
      const timeField = layer.timeInfo?.startField && fields.some(f => f.name === layer.timeInfo?.startField) ? layer.timeInfo.startField : null
      this.entries.push({
        id: `L${n++}`,
        title,
        layer,
        geometryType: layer.geometryType ?? null,
        objectIdField: oid,
        fields,
        timeField,
        isTable: !layer.geometryType
      })
    }
  }

  get layers (): LayerEntry[] { return this.entries }

  getLayer (id: unknown): LayerEntry {
    const s = String(id ?? '')
    const e = this.entries.find(x => x.id.toLowerCase() === s.toLowerCase()) ??
      this.entries.find(x => x.title.toLowerCase() === s.toLowerCase())
    if (!e) throw new DataError(`Unknown layer "${s}". Use list_layers to see the available layers.`)
    return e
  }

  field (entry: LayerEntry, name: unknown): FieldInfo {
    const s = String(name ?? '')
    const f = entry.fields.find(x => x.name.toLowerCase() === s.toLowerCase())
    if (!f) throw new DataError(`Field "${s}" is not available on ${entry.id}.`)
    return f
  }

  /** Validate an LLM-written where clause and swap value codes for real literals. */
  prepareWhere (entry: LayerEntry, where: unknown): string {
    const w = checkWhere(typeof where === 'string' ? where : '', entry.fields.map(f => f.name), this.guard.maxWhereLength)
    try {
      return this.masker.unmaskWhere(w, entry.id)
    } catch (e: any) {
      throw new GuardError(e.message)
    }
  }

  /** Layer catalog for the LLM: names and types only, never values. */
  catalog (): any[] {
    return this.entries.map(e => ({
      id: e.id,
      title: e.title,
      kind: e.isTable ? 'table' : `${e.geometryType} layer`,
      ...(e.timeField ? { timeField: e.timeField } : {}),
      fields: e.fields.filter(f => f.kind !== 'id' && f.kind !== 'other').map(f => ({
        name: f.name,
        ...(f.alias && f.alias !== f.name ? { alias: f.alias } : {}),
        kind: f.kind,
        ...(f.masked ? { coded: true } : {})
      }))
    }))
  }

  private primed: Promise<void> | null = null

  /**
   * Register the values of every coded field (distinct values via REST, or the coded-value
   * domain) so that values typed by the user can be replaced with codes before anything is sent.
   * Runs once per session; failures are ignored (best effort).
   */
  async primeCategories (maxValuesPerField = 2000): Promise<void> {
    if (!this.primed) {
      this.primed = (async () => {
        for (const entry of this.entries) {
          try { await this.ensureLoaded(entry) } catch { continue }
          for (const f of entry.fields.filter(x => x.masked)) {
            const coded = f.domain?.codedValues
            if (Array.isArray(coded) && coded.length) {
              for (const cv of coded) this.masker.code(entry.id, f.name, cv.code, cv.name)
              continue
            }
            try {
              const r = await entry.layer.queryFeatures({ where: '1=1', outFields: [f.name], returnDistinctValues: true, returnGeometry: false, num: maxValuesPerField })
              for (const feat of r.features.slice(0, maxValuesPerField)) {
                const v = feat.attributes[f.name] ?? Object.values(feat.attributes)[0]
                if (v !== null && v !== undefined && v !== '') this.masker.code(entry.id, f.name, v as any, domainLabel(f, v))
              }
            } catch { /* layer may not support distinct values; values are still masked once loaded */ }
          }
        }
      })()
    }
    await this.primed
  }

  async ensureLoaded (entry: LayerEntry): Promise<void> {
    if (entry.layer.load) await entry.layer.load()
  }

  async count (entry: LayerEntry, where: string, extra?: Record<string, unknown>): Promise<number> {
    await this.ensureLoaded(entry)
    return await entry.layer.queryFeatureCount({ where, ...(extra ?? {}) })
  }

  /** Load attribute rows (and optionally point locations) into memory for local analysis. */
  async load (entry: LayerEntry, fieldNames: string[], where: string, opts: { geometry?: boolean, signal?: AbortSignal } = {}): Promise<Dataset> {
    await this.ensureLoaded(entry)
    const fields = [...new Map(fieldNames.map(n => this.field(entry, n)).map(f => [f.name, f])).values()]
    const wantGeom = !!opts.geometry && !entry.isTable
    const key = `${entry.id}|${where}|${fields.map(f => f.name).sort().join(',')}|${wantGeom ? 'g' : ''}`
    const hit = this.cache.get(key)
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit }

    const total = await entry.layer.queryFeatureCount({ where })
    if (total > this.guard.maxFeatures) {
      throw new DataError(`${total} features match, more than the limit of ${this.guard.maxFeatures}. Add a filter, or use stats_server for server-side aggregation.`)
    }
    const outFields = [entry.objectIdField, ...fields.map(f => f.name)]
    const base: Record<string, unknown> = { where, outFields, returnGeometry: wantGeom }
    if (wantGeom) base.outSpatialReference = { wkid: 4326 }

    const features: Array<{ attributes: Record<string, unknown>, geometry?: any }> = []
    const pageSize = entry.layer.capabilities?.query?.maxRecordCount ?? entry.layer.sourceJSON?.maxRecordCount ?? 1000
    if (entry.layer.capabilities?.query?.supportsPagination) {
      for (let start = 0; start < total; start += pageSize) {
        if (opts.signal?.aborted) throw new DataError('Stopped.')
        const r = await entry.layer.queryFeatures({ ...base, start, num: pageSize, orderByFields: [entry.objectIdField] })
        features.push(...r.features)
        if (!r.features.length) break
      }
    } else if (entry.layer.queryObjectIds) {
      const ids = (await entry.layer.queryObjectIds({ where })).slice().sort((a, b) => a - b)
      for (let i = 0; i < ids.length; i += pageSize) {
        if (opts.signal?.aborted) throw new DataError('Stopped.')
        const r = await entry.layer.queryFeatures({ ...base, where: '1=1', objectIds: ids.slice(i, i + pageSize) })
        features.push(...r.features)
      }
    } else {
      const r = await entry.layer.queryFeatures(base)
      features.push(...r.features)
    }

    const rows: Array<Record<string, unknown>> = []
    const objectIds: number[] = []
    const points: Array<[number, number] | null> | null = wantGeom ? [] : null
    for (const f of features) {
      const row: Record<string, unknown> = {}
      for (const fi of fields) {
        let v = f.attributes[fi.name]
        if (fi.kind === 'date' && v !== null && v !== undefined) v = toTime(v)
        row[fi.name] = v
        if (fi.masked && v !== null && v !== undefined && v !== '') this.masker.code(entry.id, fi.name, v, domainLabel(fi, v))
      }
      rows.push(row)
      objectIds.push(Number(f.attributes[entry.objectIdField]))
      if (points) points.push(pointOf(f.geometry))
    }
    const ds: Dataset = { key, layerId: entry.id, where, fields, rows, objectIds, points }
    this.remember(ds)
    return ds
  }

  /** Server-side aggregation (outStatistics). Returns raw rows; callers mask and suppress. */
  async serverStats (entry: LayerEntry, groupBy: string[], stats: Array<{ field: string, stat: string, alias: string }>, where: string, extra?: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
    await this.ensureLoaded(entry)
    if (entry.layer.capabilities?.query?.supportsStatistics === false) throw new DataError(`${entry.title} does not support server-side statistics.`)
    const r = await entry.layer.queryFeatures({
      where,
      outStatistics: stats.map(s => ({ statisticType: s.stat, onStatisticField: s.field, outStatisticFieldName: s.alias })),
      ...(groupBy.length ? { groupByFieldsForStatistics: groupBy } : {}),
      returnGeometry: false,
      ...(extra ?? {})
    })
    return r.features.map(f => f.attributes)
  }

  private remember (ds: Dataset): void {
    this.cache.set(ds.key, ds)
    let total = 0
    for (const d of this.cache.values()) total += d.rows.length
    for (const [k, d] of this.cache) {
      if (total <= this.guard.maxFeatures * 2 || this.cache.size <= 1) break
      this.cache.delete(k)
      total -= d.rows.length
    }
  }

  clearCache (): void { this.cache.clear() }
}

function toTime (v: unknown): number | null {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return v
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t }
  return null
}

/** A representative [lon, lat] for any geometry returned in WGS84. */
export function pointOf (g: any): [number, number] | null {
  if (!g) return null
  const xy = (x: unknown, y: unknown): [number, number] | null =>
    typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
  if (g.type === 'point' || (typeof g.x === 'number' && typeof g.y === 'number')) return xy(g.longitude ?? g.x, g.latitude ?? g.y)
  if (g.centroid) return xy(g.centroid.longitude ?? g.centroid.x, g.centroid.latitude ?? g.centroid.y)
  if (Array.isArray(g.rings)) return ringsCentroid(g.rings)
  const pts: number[][] = Array.isArray(g.paths) ? g.paths.flat() : Array.isArray(g.points) ? g.points : []
  if (pts.length) {
    let sx = 0; let sy = 0
    for (const p of pts) { sx += p[0]; sy += p[1] }
    return xy(sx / pts.length, sy / pts.length)
  }
  if (g.extent?.center) return xy(g.extent.center.longitude ?? g.extent.center.x, g.extent.center.latitude ?? g.extent.center.y)
  return null
}

function ringsCentroid (rings: number[][][]): [number, number] | null {
  let a = 0; let cx = 0; let cy = 0
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
      a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f
    }
  }
  if (Math.abs(a) < 1e-12) {
    const pts = rings.flat()
    if (!pts.length) return null
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]
  }
  return [cx / (3 * a), cy / (3 * a)]
}
