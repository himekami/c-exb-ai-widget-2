/**
 * Builder settings for the AI Assistant widget: map, provider, system prompt, guardrails and chat UI.
 * There is deliberately no API key field (keys are entered by each user at runtime).
 */
import { React } from 'jimu-core'
import type { AllWidgetSettingProps } from 'jimu-for-builder'
import { MapWidgetSelector, SettingRow, SettingSection } from 'jimu-ui/advanced/setting-components'
import { Checkbox, NumericInput, Option, Select, Switch, TextArea, TextInput } from 'jimu-ui'
import type { IMConfig } from '../config'
import defaultMessages from './translations/default'
import { DEFAULT_SYSTEM_PROMPT, PROVIDER_DEFAULTS, type ProviderType, type ToolGroup, resolveSettings, validateProvider } from '../core/settings'

type Path = Array<string | number>

/** Multi-line list editor: one item per line, committed on blur. */
function ListInput (props: { value: string[], label: string, onCommit: (v: string[]) => void }): React.ReactElement {
  const [text, setText] = React.useState(props.value.join('\n'))
  React.useEffect(() => { setText(props.value.join('\n')) }, [props.value.join('\n')])
  return (
    <TextArea
      aria-label={props.label}
      value={text}
      height={80}
      onChange={(e: any) => setText(e.target.value)}
      onBlur={() => props.onCommit(text.split('\n').map(s => s.trim()).filter(Boolean))}
    />
  )
}

const Setting = (props: AllWidgetSettingProps<IMConfig>): React.ReactElement => {
  const s = resolveSettings(props.config)
  const t = (id: string): string => props.intl.formatMessage({ id, defaultMessage: (defaultMessages as any)[id] ?? id })

  const set = (path: Path, value: unknown): void => {
    const base: any = props.config ?? {}
    const next = typeof base.setIn === 'function' ? base.setIn(path, value) : setPlain(base, path, value)
    props.onSettingChange({ id: props.id, config: next })
  }

  const setProviderType = (type: ProviderType): void => {
    const base: any = props.config
    const p = { ...s.provider, type, ...PROVIDER_DEFAULTS[type] }
    props.onSettingChange({ id: props.id, config: base?.set ? base.set('provider', p) : { ...base, provider: p } })
  }

  const toggleGroup = (g: ToolGroup, on: boolean): void => {
    const groups = new Set(s.guardrails.enabledToolGroups)
    if (on) groups.add(g); else groups.delete(g)
    set(['guardrails', 'enabledToolGroups'], [...groups])
  }

  const errors = validateProvider(s.provider)
  const num = (path: Path, value: number, min: number, max: number, step = 1): React.ReactElement => (
    <NumericInput size='sm' value={value} min={min} max={max} step={step} style={{ width: 100 }}
      onChange={(v: number) => { if (typeof v === 'number' && Number.isFinite(v)) set(path, Math.min(max, Math.max(min, v))) }} />
  )
  const sw = (path: Path, checked: boolean, label: string): React.ReactElement => (
    <SettingRow label={label}>
      <Switch checked={checked} aria-label={label} onChange={(e: any) => set(path, e.target.checked)} />
    </SettingRow>
  )
  const g = s.guardrails

  return (
    <div className='widget-setting-ai-assistant'>
      <SettingSection title={t('map')}>
        <SettingRow>
          <MapWidgetSelector useMapWidgetIds={props.useMapWidgetIds} onSelect={(ids: string[]) => props.onSettingChange({ id: props.id, useMapWidgetIds: ids })} />
        </SettingRow>
        <SettingRow><small>{t('mapHelp')}</small></SettingRow>
      </SettingSection>

      <SettingSection title={t('provider')}>
        <SettingRow flow='wrap' label={t('providerType')}>
          <Select size='sm' value={s.provider.type} onChange={(e: any) => setProviderType(e.target.value)}>
            <Option value='openai-compatible'>{t('openaiCompatible')}</Option>
            <Option value='anthropic'>{t('anthropic')}</Option>
            <Option value='openrouter'>{t('openrouter')}</Option>
          </Select>
        </SettingRow>
        <SettingRow flow='wrap' label={t('model')}>
          <TextInput size='sm' className='w-100' value={s.provider.model} onChange={(e: any) => set(['provider', 'model'], e.target.value)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('baseUrl')}>
          <TextInput size='sm' className='w-100' value={s.provider.baseUrl} placeholder={PROVIDER_DEFAULTS[s.provider.type].baseUrl}
            onChange={(e: any) => set(['provider', 'baseUrl'], e.target.value.trim())} />
          <small>{s.provider.type === 'openai-compatible' ? t('baseUrlHelpOpenai') : t('baseUrlHelpOptional')}</small>
        </SettingRow>
        {errors.length > 0 && <SettingRow><small role='alert' style={{ color: 'var(--sys-color-error-main, #c62828)' }}>{errors.map(e => t(e)).join(' ')}</small></SettingRow>}
        <SettingRow><small>{t('keyNote')}</small></SettingRow>
        <SettingRow label={t('maxTokens')}>{num(['provider', 'maxTokens'], s.provider.maxTokens, 256, 128000, 256)}</SettingRow>
        <SettingRow label={t('timeout')}>{num(['provider', 'timeoutSeconds'], s.provider.timeoutSeconds, 10, 900)}</SettingRow>
        {sw(['provider', 'stream'], s.provider.stream, t('stream'))}
        {s.provider.type !== 'anthropic' && (
          <React.Fragment>
            <SettingRow flow='wrap' label={t('temperature')}>
              <TextInput size='sm' value={s.provider.temperature === null ? '' : String(s.provider.temperature)}
                onChange={(e: any) => { const v = e.target.value.trim(); const n = Number(v); set(['provider', 'temperature'], v === '' || !Number.isFinite(n) ? null : Math.max(0, Math.min(2, n))) }} />
            </SettingRow>
            {s.provider.type === 'openai-compatible' && (
              <SettingRow flow='wrap' label={t('maxTokensParam')}>
                <Select size='sm' value={s.provider.maxTokensParam} onChange={(e: any) => set(['provider', 'maxTokensParam'], e.target.value)}>
                  <Option value='max_tokens'>max_tokens</Option>
                  <Option value='max_completion_tokens'>max_completion_tokens</Option>
                </Select>
              </SettingRow>
            )}
          </React.Fragment>
        )}
        {s.provider.type === 'anthropic' && (
          <React.Fragment>
            <SettingRow flow='wrap' label={t('effort')}>
              <Select size='sm' value={s.provider.effort ?? ''} onChange={(e: any) => set(['provider', 'effort'], e.target.value || null)}>
                <Option value=''>{t('effortDefault')}</Option>
                {['low', 'medium', 'high', 'xhigh', 'max'].map(v => <Option key={v} value={v}>{v}</Option>)}
              </Select>
            </SettingRow>
            {sw(['provider', 'anthropicFallbacks'], s.provider.anthropicFallbacks, t('fallbacks'))}
          </React.Fragment>
        )}
      </SettingSection>

      <SettingSection title={t('systemPrompt')}>
        <SettingRow flow='wrap'>
          <TextArea aria-label={t('systemPrompt')} height={160} value={s.systemPrompt} onChange={(e: any) => set(['systemPrompt'], e.target.value)} />
          <small>{t('systemPromptHelp')}</small>
        </SettingRow>
        <SettingRow>
          <button type='button' className='btn btn-sm btn-default' onClick={() => set(['systemPrompt'], DEFAULT_SYSTEM_PROMPT)}>{t('resetPrompt')}</button>
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('guardrails')}>
        <SettingRow flow='wrap' label={t('topicScope')}>
          <Select size='sm' value={g.topicScope} onChange={(e: any) => set(['guardrails', 'topicScope'], e.target.value)}>
            <Option value='gis'>{t('topicGis')}</Option>
            <Option value='open'>{t('topicOpen')}</Option>
          </Select>
        </SettingRow>
        <SettingRow flow='wrap' label={t('toolGroups')}>
          {([['discovery', 'groupDiscovery'], ['statistics', 'groupStatistics'], ['map', 'groupMap'], ['infographics', 'groupInfographics']] as Array<[ToolGroup, string]>).map(([grp, label]) => (
            <label key={grp} className='d-flex align-items-center w-100' style={{ gap: 6 }}>
              <Checkbox checked={g.enabledToolGroups.includes(grp)} onChange={(e: any) => toggleGroup(grp, e.target.checked)} /> {t(label)}
            </label>
          ))}
        </SettingRow>
        {sw(['guardrails', 'confirmMapActions'], g.confirmMapActions, t('confirmMapActions'))}
        {sw(['guardrails', 'piiCheck'], g.piiCheck, t('piiCheck'))}
        {sw(['guardrails', 'allowExtremes'], g.allowExtremes, t('allowExtremes'))}
        <SettingRow label={t('minGroupSize')}>{num(['guardrails', 'minGroupSize'], g.minGroupSize, 1, 1000)}</SettingRow>
        <SettingRow label={t('maxFeatures')}>{num(['guardrails', 'maxFeatures'], g.maxFeatures, 100, 500000, 1000)}</SettingRow>
        <SettingRow label={t('maxToolCalls')}>{num(['guardrails', 'maxToolCallsPerTurn'], g.maxToolCallsPerTurn, 1, 30)}</SettingRow>
        <SettingRow label={t('maxTurns')}>{num(['guardrails', 'maxTurns'], g.maxTurns, 1, 500)}</SettingRow>
        <SettingRow label={t('requestsPerMinute')}>{num(['guardrails', 'requestsPerMinute'], g.requestsPerMinute, 1, 600)}</SettingRow>
        <SettingRow label={t('toolTimeout')}>{num(['guardrails', 'toolTimeoutSeconds'], g.toolTimeoutSeconds, 5, 600)}</SettingRow>
        <SettingRow label={t('maxWhereLength')}>{num(['guardrails', 'maxWhereLength'], g.maxWhereLength, 50, 2000, 50)}</SettingRow>
        <SettingRow flow='wrap' label={t('allowedLayers')}>
          <ListInput label={t('allowedLayers')} value={g.allowedLayers} onCommit={v => set(['guardrails', 'allowedLayers'], v)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('deniedFields')}>
          <ListInput label={t('deniedFields')} value={g.deniedFields} onCommit={v => set(['guardrails', 'deniedFields'], v)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('unmaskedFields')}>
          <ListInput label={t('unmaskedFields')} value={g.unmaskedFields} onCommit={v => set(['guardrails', 'unmaskedFields'], v)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('blockedPhrases')}>
          <ListInput label={t('blockedPhrases')} value={g.blockedPhrases} onCommit={v => set(['guardrails', 'blockedPhrases'], v)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('refusalMessage')}>
          <TextInput size='sm' className='w-100' value={g.refusalMessage} onChange={(e: any) => set(['guardrails', 'refusalMessage'], e.target.value)} />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('ui')}>
        <SettingRow flow='wrap' label={t('welcomeMessage')}>
          <TextArea aria-label={t('welcomeMessage')} height={60} value={s.ui.welcomeMessage} onChange={(e: any) => set(['ui', 'welcomeMessage'], e.target.value)} />
        </SettingRow>
        <SettingRow flow='wrap' label={t('suggestedPrompts')}>
          <ListInput label={t('suggestedPrompts')} value={s.ui.suggestedPrompts} onCommit={v => set(['ui', 'suggestedPrompts'], v)} />
        </SettingRow>
        {sw(['ui', 'showToolCards'], s.ui.showToolCards, t('showToolCards'))}
        {sw(['ui', 'showInspector'], s.ui.showInspector, t('showInspector'))}
      </SettingSection>
    </div>
  )
}

function setPlain (obj: any, path: Path, value: unknown): any {
  if (!path.length) return value
  const [k, ...rest] = path
  return { ...(obj ?? {}), [k]: setPlain(obj?.[k], rest, value) }
}

export default Setting
