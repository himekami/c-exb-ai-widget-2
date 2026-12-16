/** Test doubles: an in-memory feature layer that answers the Maps SDK query calls, and a fake view. */
import type { QueryableLayer } from '../widgets/ai-assistant/src/core/data/service'
import type { MapModules, ViewLike } from '../widgets/ai-assistant/src/core/map/controller'

export interface FakeFeature { attributes: Record<string, any>, geometry?: { x: number, y: number } }

/** Evaluates the small where-clause subset used in tests: comparisons joined by AND, IS NULL, 1=1. */
export function matchWhere (where: string | undefined, a: Record<string, any>): boolean {
  const w = (where ?? '').trim()
  if (!w || w === '1=1') return true
  return w.split(/\s+AND\s+/i).every(part => {
    const p = part.trim().replace(/^\(|\)$/g, '')
    if (p === '1=1') return true
    let m = /^(\w+)\s+IS\s+(NOT\s+)?NULL$/i.exec(p)
    if (m) { const isNull = a[m[1]] === null || a[m[1]] === undefined; return m[2] ? !isNull : isNull }
    m = /^(\w+)\s*(=|<>|>=|<=|>|<)\s*('(?:[^']|'')*'|-?\d+(?:\.\d+)?)$/.exec(p)
    if (!m) throw new Error(`fake layer cannot parse where: ${p}`)
    const v = a[m[1]]
    const lit: any = m[3].startsWith("'") ? m[3].slice(1, -1).replace(/''/g, "'") : Number(m[3])
    switch (m[2]) {
      case '=': return v === lit
      case '<>': return v !== lit
      case '>': return v > lit
      case '<': return v < lit
      case '>=': return v >= lit
      default: return v <= lit
    }
  })
}

function haversine (lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371008.8; const rad = Math.PI / 180
  const dlat = (lat2 - lat1) * rad; const dlon = (lon2 - lon1) * rad
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dlon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export class FakeLayer implements QueryableLayer {
  type = 'feature'
  objectIdField = 'OBJECTID'
  calls: any[] = []
  visible = true
  opacity = 1
  renderer: any = { type: 'simple', clone () { return { ...this, cloned: true } } }
  capabilities: any
  timeInfo: any = null

  constructor (
    public id: string,
    public title: string,
    public geometryType: string | null,
    public fields: any[],
    public features: FakeFeature[],
    opts: { pagination?: boolean, maxRecordCount?: number, timeField?: string } = {}
  ) {
    this.capabilities = { query: { supportsPagination: opts.pagination ?? true, maxRecordCount: opts.maxRecordCount ?? 50, supportsStatistics: true } }
    if (opts.timeField) this.timeInfo = { startField: opts.timeField }
  }

  async load (): Promise<void> {}

  private filter (q: any): FakeFeature[] {
    let fs = this.features.filter(f => matchWhere(q.where, f.attributes))
    if (q.objectIds) { const s = new Set(q.objectIds); fs = fs.filter(f => s.has(f.attributes.OBJECTID)) }
    if (q.geometry) {
      const g = q.geometry
      if (q.distance && g.type === 'point') fs = fs.filter(f => f.geometry && haversine(g.longitude, g.latitude, f.geometry.x, f.geometry.y) <= q.distance)
      else if (g.xmin !== undefined) fs = fs.filter(f => f.geometry && f.geometry.x >= g.xmin && f.geometry.x <= g.xmax && f.geometry.y >= g.ymin && f.geometry.y <= g.ymax)
    }
    return fs
  }

  async queryFeatureCount (q: any): Promise<number> {
    this.calls.push({ op: 'count', ...q })
    return this.filter(q).length
  }

  async queryObjectIds (q: any): Promise<number[]> {
    this.calls.push({ op: 'ids', ...q })
    return this.filter(q).map(f => f.attributes.OBJECTID)
  }

  async queryExtent (q: any): Promise<{ count: number, extent: any }> {
    const fs = this.filter(q)
    return { count: fs.length, extent: fs.length ? { xmin: 0, ymin: 0, xmax: 1, ymax: 1 } : null }
  }

  async queryFeatures (q: any): Promise<{ features: any[], exceededTransferLimit?: boolean }> {
    this.calls.push({ op: 'features', ...q })
    let fs = this.filter(q)
    if (q.outStatistics) {
      const groups = new Map<string, FakeFeature[]>()
      for (const f of fs) {
        const k = JSON.stringify((q.groupByFieldsForStatistics ?? []).map((g: string) => f.attributes[g]))
        groups.set(k, [...(groups.get(k) ?? []), f])
      }
      if (!groups.size && !(q.groupByFieldsForStatistics ?? []).length) groups.set('[]', [])
      const features = [...groups.entries()].map(([k, members]) => {
        const attrs: Record<string, any> = {}
        ;(q.groupByFieldsForStatistics ?? []).forEach((g: string, i: number) => { attrs[g] = JSON.parse(k)[i] })
        for (const s of q.outStatistics) {
          const xs = members.map(m => m.attributes[s.onStatisticField]).filter((v: any) => typeof v === 'number')
          const sum = xs.reduce((a: number, b: number) => a + b, 0)
          attrs[s.outStatisticFieldName] = s.statisticType === 'count' ? members.filter(m => m.attributes[s.onStatisticField] !== null).length
            : s.statisticType === 'sum' ? sum : s.statisticType === 'avg' ? (xs.length ? sum / xs.length : null)
              : s.statisticType === 'min' ? Math.min(...xs) : s.statisticType === 'max' ? Math.max(...xs) : null
        }
        return { attributes: attrs }
      })
      return { features }
    }
    if (q.returnDistinctValues) {
      const f = q.outFields[0]
      const seen = [...new Set(fs.map(x => x.attributes[f]))]
      return { features: seen.map(v => ({ attributes: { [f]: v } })) }
    }
    if (q.orderByFields) fs = fs.slice().sort((a, b) => a.attributes.OBJECTID - b.attributes.OBJECTID)
    const max = this.capabilities.query.maxRecordCount
    if (q.start !== undefined) fs = fs.slice(q.start, q.start + Math.min(q.num ?? max, max))
    else fs = fs.slice(0, max)
    const out = q.outFields ?? ['*']
    return {
      features: fs.map(f => ({
        attributes: out.includes('*') ? { ...f.attributes } : Object.fromEntries(out.map((n: string) => [n, f.attributes[n]])),
        geometry: q.returnGeometry && f.geometry ? { type: 'point', x: f.geometry.x, y: f.geometry.y } : undefined
      }))
    }
  }
}

/** Deterministic random numbers for test data. */
export function rng (seed: number): () => number {
  let a = seed >>> 0
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export const PARCEL_FIELDS = [
  { name: 'OBJECTID', type: 'oid' },
  { name: 'DISTRICT', alias: 'District', type: 'string' },
  { name: 'LANDUSE', type: 'small-integer', domain: { type: 'coded-value', codedValues: [{ code: 1, name: 'Residential' }, { code: 2, name: 'Commercial' }, { code: 3, name: 'Industrial' }] } },
  { name: 'AREA_M2', type: 'double' },
  { name: 'VALUE_RM', type: 'double' },
  { name: 'FLOORS', type: 'integer' },
  { name: 'BUILT', type: 'date' },
  { name: 'OWNER_IC_NO', type: 'string' },
  { name: 'OWNER_PHONE', type: 'string' }
]

/** 200 parcels: Kampung Baru (80, high value cluster), Bangsar (70), Cheras (45), Sentul (5, a small group). */
export function makeParcels (seed = 7): FakeLayer {
  const rand = rng(seed)
  const districts: Array<[string, number, number, number]> = [
    ['Kampung Baru', 80, 101.70, 3.16], ['Bangsar', 70, 101.67, 3.13], ['Cheras', 45, 101.74, 3.09], ['Sentul', 5, 101.69, 3.19]
  ]
  const features: FakeFeature[] = []
  let id = 1
  for (const [name, n, lon, lat] of districts) {
    for (let i = 0; i < n; i++) {
      const area = 200 + rand() * 800
      const floors = 1 + Math.floor(rand() * 10)
      const value = 50000 + area * (name === 'Kampung Baru' ? 900 : 300) + floors * 20000 + (rand() - 0.5) * 40000
      features.push({
        attributes: {
          OBJECTID: id++,
          DISTRICT: name,
          LANDUSE: 1 + (i % 3),
          AREA_M2: area,
          VALUE_RM: value,
          FLOORS: floors,
          BUILT: Date.UTC(2010 + (i % 12), i % 12, 1 + (i % 27)),
          OWNER_IC_NO: `8001011${String(id).padStart(5, '0')}`,
          OWNER_PHONE: '012-3456789'
        },
        geometry: { x: lon + (rand() - 0.5) * 0.01, y: lat + (rand() - 0.5) * 0.01 }
      })
    }
  }
  return new FakeLayer('parcels-layer', 'Parcels', 'polygon', PARCEL_FIELDS, features, { timeField: 'BUILT' })
}

export class FakeView implements ViewLike {
  added: any[] = []
  removed: any[] = []
  goTos: any[] = []
  layerViews = new Map<any, any>()
  extent = { xmin: 101.66, ymin: 3.12, xmax: 101.68, ymax: 3.14, spatialReference: { wkid: 4326 } }
  map = {
    add: (l: any) => { this.added.push(l) },
    remove: (l: any) => { this.removed.push(l) },
    bookmarks: [{ name: 'City Centre', viewpoint: { scale: 5000 } }]
  }

  async goTo (target: any): Promise<void> { this.goTos.push(target) }

  async whenLayerView (layer: any): Promise<any> {
    let lv = this.layerViews.get(layer)
    if (!lv) {
      lv = { filter: null, highlighted: [] as number[][], highlight (ids: number[]) { this.highlighted.push(ids); return { remove: () => { lv.removedHighlights = (lv.removedHighlights ?? 0) + 1 } } } }
      this.layerViews.set(layer, lv)
    }
    return lv
  }
}

export const fakeModules: MapModules = {
  Graphic: class { constructor (public props: any) {} } as any,
  GraphicsLayer: class { constructor (public props: any) {} } as any
}
