import type { ToolSpec } from '../llm/types'
import type { GuardrailSettings } from '../settings'
import { statisticsTools } from './statistics'
import { mapTools } from './map-actions'
import { infographicTools } from './infographics'
import type { ToolDef } from './types'

export * from './types'
export { validateArgs } from './validate'

export const ALL_TOOLS: ToolDef[] = [...statisticsTools, ...mapTools, ...infographicTools]

/** Tools offered to the LLM, filtered by the enabled groups and whether a map is connected. */
export function activeTools (guard: GuardrailSettings, hasMap: boolean): ToolDef[] {
  return ALL_TOOLS.filter(t => guard.enabledToolGroups.includes(t.group) && (hasMap || !t.needsMap))
}

export function toSpecs (tools: ToolDef[]): ToolSpec[] {
  return tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters }))
}
