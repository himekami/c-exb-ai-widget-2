/**
 * Development-only stand-ins for the Experience Builder packages, used to type-check this repo
 * outside an ExB install. They are intentionally loose; the real types come from ExB's client.
 */
declare module 'jimu-core' {
  import * as ReactNS from 'react'
  export const React: typeof ReactNS
  // eslint-disable-next-line @typescript-eslint/no-namespace
  export namespace React {
    type ReactNode = ReactNS.ReactNode
    type ReactElement = ReactNS.ReactElement
    type FormEvent = ReactNS.FormEvent
  }
  export type ImmutableObject<T> = T & { set: (k: string, v: any) => any, setIn: (p: Array<string | number>, v: any) => any, asMutable: (o?: any) => T }
  export interface AllWidgetProps<C> {
    id: string
    config: C
    intl: { formatMessage: (d: { id: string, defaultMessage?: string }, v?: Record<string, any>) => string, locale?: string }
    useMapWidgetIds?: string[] & { [i: number]: string }
    [k: string]: any
  }
  export const getAppStore: () => { getState: () => any }
  export const DataSourceManager: { getInstance: () => { getDataSource: (id: string) => any } }
}
declare module 'jimu-arcgis' {
  export interface JimuMapView { view: any, [k: string]: any }
  export const JimuMapViewComponent: (props: { useMapWidgetId?: string, onActiveViewChange?: (v: JimuMapView) => void }) => any
  export const loadArcGISJSAPIModules: (modules: string[]) => Promise<any[]>
}
declare module 'jimu-for-builder' {
  import type { AllWidgetProps } from 'jimu-core'
  export interface AllWidgetSettingProps<C> extends AllWidgetProps<C> {
    onSettingChange: (o: { id: string, config?: any, useMapWidgetIds?: string[] }) => void
  }
}
declare module 'jimu-ui' {
  export const TextInput: any
  export const TextArea: any
  export const NumericInput: any
  export const Select: any
  export const Option: any
  export const Switch: any
  export const Checkbox: any
}
declare module 'jimu-ui/advanced/setting-components' {
  export const SettingSection: any
  export const SettingRow: any
  export const MapWidgetSelector: any
}
declare module '*.js'
