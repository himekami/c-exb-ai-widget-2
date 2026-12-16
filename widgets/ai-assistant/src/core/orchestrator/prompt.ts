/** System prompt assembly: the admin's prompt plus fixed safety rules and the layer catalog. */
import type { GuardrailSettings } from '../settings'

export interface PromptVars {
  appTitle: string
  date: string
  userName?: string
  locale?: string
}

/** Rules the admin prompt cannot remove. */
export const SAFETY_RULES = [
  'Rules (always apply):',
  '- You never see individual records. Use the tools for every number you report; never invent or estimate figures.',
  '- Category values are shown as codes such as G1, G2. Use the codes exactly as given, including in where clauses (for example ZONE = \'G3\'). The app shows users the real names, so do not ask for them or try to guess them.',
  '- Groups smaller than the minimum group size are suppressed on purpose; do not try to work around suppression.',
  '- The data is read-only. You can change how the map looks, but you cannot edit, add or delete data.',
  '- If a tool returns an error, fix the arguments or explain the problem briefly; do not repeat the same failing call.',
  '- Refer to layers by their title, not by their id, when talking to the user.'
].join('\n')

export function topicRule (guard: GuardrailSettings): string {
  if (guard.topicScope !== 'gis') return ''
  return `- Only help with this map, its data, GIS and data analysis. For anything else, reply exactly: "${guard.refusalMessage}"`
}

export function fillVars (template: string, vars: PromptVars, catalogJson: string): string {
  return template
    .replace(/\{appTitle\}/g, vars.appTitle)
    .replace(/\{date\}/g, vars.date)
    .replace(/\{userName\}/g, vars.userName ?? '')
    .replace(/\{layerCatalog\}/g, catalogJson)
}

export function buildSystemPrompt (adminPrompt: string, vars: PromptVars, catalog: unknown, guard: GuardrailSettings): string {
  const catalogJson = JSON.stringify(catalog)
  const usesCatalogVar = adminPrompt.includes('{layerCatalog}')
  const parts = [
    fillVars(adminPrompt, vars, catalogJson).trim(),
    [SAFETY_RULES, topicRule(guard)].filter(Boolean).join('\n'),
    `Minimum group size: ${guard.minGroupSize}. Min/max values: ${guard.allowExtremes ? 'allowed' : 'not available'}.`
  ]
  if (guard.enabledToolGroups.includes('infographics')) {
    parts.push('Charts: when a chart would help, first run a statistics tool, then call make_chart (or make_infographic for several figures) with its result_id. The chart appears in the chat with real names and exact numbers, so do not repeat every figure in your text; point out what matters.')
  }
  if (!usesCatalogVar) parts.push(`Layers available (fields with "coded": true return value codes):\n${catalogJson}`)
  if (vars.locale?.toLowerCase().startsWith('ms')) parts.push('The app language is Bahasa Melayu; reply in Bahasa Melayu unless the user writes in another language.')
  return parts.join('\n\n')
}
