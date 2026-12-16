/**
 * Map actions on an ArcGIS Maps SDK MapView/SceneView. Every change the assistant makes is
 * recorded so "reset" can undo it. Nothing is written to services.
 */
import type { LayerEntry } from '../data/service'
import type { HotClass } from '../analysis/hotspot'

/** Constructors loaded by the widget runtime (via jimu-arcgis loadArcGISJSAPIModules). */
export interface MapModules {
  Graphic: new (props: any) => any
  GraphicsLayer: new (props: any) => any
}

/** The subset of the MapView API that the controller uses. */
export interface ViewLike {
  map: { add: (layer: any) => void, remove: (layer: any) => void, bookmarks?: { toArray?: () => any[], items?: any[] } | any[] | null }
  extent?: any
  goTo: (target: any, options?: any) => Promise<unknown>
  whenLayerView: (layer: any) => Promise<any>
}

export interface HotspotFeature {
  /** Polygon ring in lon/lat (count mode) or a point [lon, lat] (value mode). */
  ring?: Array<[number, number]>
  point?: [number, number]
  cls: HotClass
}

export const HOT_COLORS: Record<HotClass, string> = {
  hot99: '#d62f27', hot95: '#ed7551', hot90: '#fab984', ns: '#d9d9d9', cold90: '#c0ccbe', cold95: '#849eba', cold99: '#4575b5'
}

interface LayerState { visible?: boolean, opacity?: number, renderer?: any, rendererSet?: boolean, filterSet?: boolean }

export class MapController {
  private readonly original = new Map<any, LayerState>()
  private readonly highlights = new Map<any, { remove: () => void }>()
  private readonly selected = new Set<any>()
  private resultsLayer: any = null

  constructor (
    private readonly view: ViewLike,
    private readonly modules: MapModules,
    /** Publishes a selection to the Experience Builder data source; returns false if not possible. */
    private readonly publishSelection?: (layer: any, objectIds: number[]) => Promise<boolean>
  ) {}

  private state (layer: any): LayerState {
    let s = this.original.get(layer)
    if (!s) { s = {}; this.original.set(layer, s) }
    return s
  }

  async zoomTo (entry: LayerEntry, where: string): Promise<number> {
    const layer: any = entry.layer
    if (typeof layer.queryExtent !== 'function') throw new Error(`${entry.title} cannot be zoomed to.`)
    const res = await layer.queryExtent({ where })
    if (!res?.count || !res.extent) return 0
    const target = typeof res.extent.expand === 'function' ? res.extent.clone?.().expand?.(1.25) ?? res.extent : res.extent
    await this.view.goTo(target, { duration: 800 })
    return res.count
  }

  async goToBookmark (name: string): Promise<boolean> {
    const bm = this.bookmarks().find(b => String(b.name).toLowerCase() === name.toLowerCase())
    if (!bm) return false
    await this.view.goTo(bm.viewpoint ?? bm.extent, { duration: 800 })
    return true
  }

  /** Current view extent (in the view's spatial reference) for spatial queries. */
  viewExtent (): any {
    return this.view.extent ?? null
  }

  bookmarks (): any[] {
    const b: any = this.view.map.bookmarks
    if (!b) return []
    if (Array.isArray(b)) return b
    if (typeof b.toArray === 'function') return b.toArray()
    return b.items ?? []
  }

  setVisibility (entry: LayerEntry, visible: boolean): void {
    const layer: any = entry.layer
    const s = this.state(layer)
    if (s.visible === undefined) s.visible = layer.visible
    layer.visible = visible
  }

  setOpacity (entry: LayerEntry, opacity: number): void {
    const layer: any = entry.layer
    const s = this.state(layer)
    if (s.opacity === undefined) s.opacity = layer.opacity
    layer.opacity = Math.max(0, Math.min(1, opacity))
  }

  /** Client-side filter on the layer view (the layer's own definition expression is untouched). */
  async filter (entry: LayerEntry, where: string | null): Promise<void> {
    const lv = await this.view.whenLayerView(entry.layer)
    this.state(entry.layer).filterSet = true
    lv.filter = where ? { where } : null
  }

  async highlight (entry: LayerEntry, objectIds: number[]): Promise<void> {
    this.highlights.get(entry.layer)?.remove()
    this.highlights.delete(entry.layer)
    if (!objectIds.length) return
    const lv = await this.view.whenLayerView(entry.layer)
    if (typeof lv.highlight === 'function') this.highlights.set(entry.layer, lv.highlight(objectIds))
  }

  async select (entry: LayerEntry, objectIds: number[]): Promise<boolean> {
    await this.highlight(entry, objectIds)
    if (!this.publishSelection) return false
    this.selected.add(entry.layer)
    try { return await this.publishSelection(entry.layer, objectIds) } catch { return false }
  }

  setRenderer (entry: LayerEntry, renderer: any): void {
    const layer: any = entry.layer
    const s = this.state(layer)
    if (!s.rendererSet) {
      s.rendererSet = true
      s.renderer = layer.renderer && typeof layer.renderer.clone === 'function' ? layer.renderer.clone() : layer.renderer
    }
    layer.renderer = renderer
  }

  showHotspots (features: HotspotFeature[], title: string): void {
    this.clearResults()
    const graphics = features.map(f => {
      const color = HOT_COLORS[f.cls]
      if (f.ring) {
        return new this.modules.Graphic({
          geometry: { type: 'polygon', rings: [f.ring], spatialReference: { wkid: 4326 } },
          symbol: { type: 'simple-fill', color: hexWithAlpha(color, 0.65), outline: { color: [255, 255, 255, 0.6], width: 0.5 } },
          attributes: { class: f.cls }
        })
      }
      return new this.modules.Graphic({
        geometry: { type: 'point', longitude: f.point![0], latitude: f.point![1], spatialReference: { wkid: 4326 } },
        symbol: { type: 'simple-marker', size: f.cls === 'ns' ? 5 : 8, color, outline: { color: [255, 255, 255, 0.8], width: 0.5 } },
        attributes: { class: f.cls }
      })
    })
    this.resultsLayer = new this.modules.GraphicsLayer({ title, listMode: 'hide', graphics })
    this.view.map.add(this.resultsLayer)
  }

  clearResults (): void {
    if (this.resultsLayer) {
      this.view.map.remove(this.resultsLayer)
      this.resultsLayer = null
    }
  }

  get hasChanges (): boolean {
    return this.original.size > 0 || this.highlights.size > 0 || this.selected.size > 0 || !!this.resultsLayer
  }

  async reset (): Promise<void> {
    for (const h of this.highlights.values()) { try { h.remove() } catch { /* ignore */ } }
    this.highlights.clear()
    for (const [layer, s] of this.original) {
      if (s.visible !== undefined) layer.visible = s.visible
      if (s.opacity !== undefined) layer.opacity = s.opacity
      if (s.rendererSet) layer.renderer = s.renderer
      if (s.filterSet) {
        try { (await this.view.whenLayerView(layer)).filter = null } catch { /* ignore */ }
      }
    }
    this.original.clear()
    this.clearResults()
    for (const layer of this.selected) {
      try { await this.publishSelection?.(layer, []) } catch { /* best effort */ }
    }
    this.selected.clear()
  }
}

export function hexWithAlpha (hex: string, alpha: number): number[] {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), alpha]
}
