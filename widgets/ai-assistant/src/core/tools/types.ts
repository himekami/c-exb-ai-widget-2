import type { JsonSchema } from '../llm/types'
import type { DataService } from '../data/service'
import type { CategoryMasker } from '../privacy/masker'
import type { Policy } from '../analysis/stats'
import type { GuardrailSettings, ToolGroup } from '../settings'
import type { MapController } from '../map/controller'
import type { ChartModel } from '../viz/chart'
import type { InfographicModel } from '../viz/infographic'
import type { VizText } from '../viz/text'

/** Something the widget draws in the chat (never sent to the LLM). */
export type ToolView = { kind: 'chart', chart: ChartModel } | { kind: 'infographic', info: InfographicModel }

export interface StoredResult {
  id: string
  tool: string
  /** What the LLM saw (masked aggregates). */
  llm: Record<string, unknown>
  /** Local-only detail (never sent to the LLM), e.g. full series for charts. */
  data?: unknown
}

export class ResultStore {
  private readonly items = new Map<string, StoredResult>()
  private next = 1
  add (tool: string, llm: Record<string, unknown>, data?: unknown): string {
    const id = `R${this.next++}`
    this.items.set(id, { id, tool, llm, data })
    if (this.items.size > 100) this.items.delete(this.items.keys().next().value as string)
    return id
  }

  get (id: string): StoredResult | undefined { return this.items.get(id) }
  clear (): void { this.items.clear() }
}

export interface ToolContext {
  data: DataService
  masker: CategoryMasker
  policy: Policy
  guard: GuardrailSettings
  map: MapController | null
  results: ResultStore
  signal?: AbortSignal
  /** Wording for charts in the app language (English when absent). */
  text?: VizText
}

export interface ToolOutput {
  /** Aggregates for the LLM. Category values must already be codes. */
  llm: Record<string, unknown>
  /** One-line summary for the tool card (codes are turned back into names for display). */
  summary: string
  /** Local-only detail kept with the result (e.g. scatter samples, long series). */
  data?: unknown
  /** Chart or infographic drawn in the chat (display only, names not codes). */
  view?: ToolView
}

export interface ToolDef {
  name: string
  group: ToolGroup
  description: string
  parameters: JsonSchema
  /** Changes the map (subject to the "confirm map actions" guardrail). */
  mutatesMap?: boolean
  /** Needs a connected map widget. */
  needsMap?: boolean
  run: (args: Record<string, any>, ctx: ToolContext) => Promise<ToolOutput>
}

export class ToolFailure extends Error {
  constructor (message: string) { super(message); this.name = 'ToolFailure' }
}
