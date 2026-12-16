/**
 * Glue between the Experience Builder map widget (JimuMapView) and the framework-free core.
 */
import { DataSourceManager } from 'jimu-core'
import { type JimuMapView, loadArcGISJSAPIModules } from 'jimu-arcgis'
import type { QueryableLayer } from '../core/data/service'
import { MapController, type MapModules } from '../core/map/controller'

let modulesPromise: Promise<MapModules> | null = null

export function loadMapModules (): Promise<MapModules> {
  if (!modulesPromise) {
    modulesPromise = loadArcGISJSAPIModules(['esri/Graphic', 'esri/layers/GraphicsLayer'])
      .then(([Graphic, GraphicsLayer]: any[]) => ({ Graphic, GraphicsLayer }))
  }
  return modulesPromise
}

function toArray (c: any): any[] {
  if (!c) return []
  if (Array.isArray(c)) return c
  if (typeof c.toArray === 'function') return c.toArray()
  return []
}

/**
 * Feature layers and tables of the map that can be queried, loaded so that their fields are known.
 * Map image sublayers, scene layers and others are not used in this version.
 */
export async function queryableLayers (jmv: JimuMapView): Promise<QueryableLayer[]> {
  const map: any = (jmv.view as any)?.map
  const candidates = [...toArray(map?.allLayers), ...toArray(map?.allTables)]
    .filter((l: any) => l && l.type === 'feature' && typeof l.queryFeatures === 'function')
  const unique = [...new Set(candidates)]
  await Promise.all(unique.map(async (l: any) => { try { await l.load() } catch { /* skipped below */ } }))
  return unique.filter((l: any) => l.loaded !== false && Array.isArray(l.fields) && l.fields.length > 0)
}

/** Publish a selection to the layer's Experience Builder data source so other widgets follow it. */
async function publishSelection (jmv: JimuMapView, layer: any, objectIds: number[]): Promise<boolean> {
  const anyView: any = jmv
  const jlv = typeof anyView.getJimuLayerViewByAPILayer === 'function' ? anyView.getJimuLayerViewByAPILayer(layer) : null
  let ds: any = null
  if (jlv && typeof jlv.getLayerDataSource === 'function') ds = jlv.getLayerDataSource()
  if (!ds && jlv?.layerDataSourceId) ds = DataSourceManager.getInstance().getDataSource(jlv.layerDataSourceId)
  if (!ds || typeof ds.selectRecordsByIds !== 'function') return false
  ds.selectRecordsByIds(objectIds.map(String))
  return true
}

export async function createMapController (jmv: JimuMapView): Promise<MapController> {
  const modules = await loadMapModules()
  return new MapController(jmv.view as any, modules, async (layer, ids) => await publishSelection(jmv, layer, ids))
}
