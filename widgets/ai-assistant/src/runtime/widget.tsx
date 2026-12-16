/**
 * AI Assistant widget (runtime). Chat UI around the framework-free core in ../core.
 */
import { React, type AllWidgetProps, getAppStore } from 'jimu-core'
import { JimuMapViewComponent, type JimuMapView } from 'jimu-arcgis'
import type { IMConfig } from '../config'
import defaultMessages from './translations/default'
import { STYLES } from './styles'
import { Markdown } from './components/markdown'
import { ConfirmBar, Inspector, KeyPrompt, ToolCard, type Translate } from './components/parts'
import { ChartView, InfographicView } from './components/charts'
import type { VizText } from '../core/viz/text'
import { createMapController, queryableLayers } from './arcgis-env'
import { resolveSettings, validateProvider } from '../core/settings'
import { createAdapter, keyRequired } from '../core/llm'
import { CategoryMasker } from '../core/privacy/masker'
import { DataService } from '../core/data/service'
import type { MapController } from '../core/map/controller'
import { Orchestrator, type ToolEvent, type TurnOutcome } from '../core/orchestrator/loop'
import type { PiiKind } from '../core/privacy/guard'

interface UiMessage {
  id: string
  role: 'user' | 'assistant' | 'notice'
  text: string
  tools: ToolEvent[]
  error?: boolean
}

interface Env { data: DataService, masker: CategoryMasker, map: MapController | null }

let seq = 0
const uid = (): string => `m${Date.now().toString(36)}${(seq++).toString(36)}`

/** True when the widget sits on a dark background (ExB dark themes), so charts use their dark steps. */
function isDarkBackground (el: HTMLElement | null): boolean {
  for (let n: HTMLElement | null = el, i = 0; n && i < 8; n = n.parentElement, i++) {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(n).backgroundColor)
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) continue
    const [r, g, b] = [m[1], m[2], m[3]].map(v => Number(v) / 255)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4
  }
  return false
}

function readKey (storageKey: string): string {
  try { return window.sessionStorage.getItem(storageKey) ?? '' } catch { return '' }
}

const Widget = (props: AllWidgetProps<IMConfig>): React.ReactElement => {
  const settings = React.useMemo(() => resolveSettings(props.config), [props.config])
  const t: Translate = React.useCallback((id, values) => props.intl.formatMessage({ id, defaultMessage: (defaultMessages as any)[id] ?? id }, values), [props.intl])
  const vizText: VizText = React.useCallback((id, values) => t(id, values), [t])
  const locale = props.intl?.locale ?? 'en'
  const mapWidgetId = props.useMapWidgetIds?.[0]
  const providerName = settings.provider.type === 'anthropic' ? t('providerAnthropic') : settings.provider.type === 'openrouter' ? t('providerOpenrouter') : t('providerOpenai')
  const storageKey = `exb-ai-assistant:${props.id}:${settings.provider.type}`

  const [jmv, setJmv] = React.useState<JimuMapView | null>(null)
  const [env, setEnv] = React.useState<Env | null>(null)
  const [envLoading, setEnvLoading] = React.useState(false)
  const [apiKey, setApiKey] = React.useState<string>(() => readKey(storageKey))
  const [messages, setMessages] = React.useState<UiMessage[]>([])
  const [input, setInput] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [requests, setRequests] = React.useState<unknown[]>([])
  const [showInspector, setShowInspector] = React.useState(false)
  const [confirm, setConfirm] = React.useState<{ text: string, ok: string, resolve: (v: boolean) => void } | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [dark, setDark] = React.useState(false)

  React.useEffect(() => {
    const check = (): void => setDark(isDarkBackground(rootRef.current))
    check()
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener?.('change', check)
    return () => mq?.removeEventListener?.('change', check)
  }, [props.theme])

  React.useEffect(() => { setApiKey(readKey(storageKey)) }, [storageKey])

  // Build the data environment from the connected map (or an empty one without a map).
  const guardKey = JSON.stringify(settings.guardrails)
  React.useEffect(() => {
    let cancelled = false
    const masker = new CategoryMasker()
    if (!jmv) {
      setEnv(mapWidgetId ? null : { data: new DataService([], settings.guardrails, masker), masker, map: null })
      return
    }
    setEnvLoading(true)
    ;(async () => {
      const [layers, map] = await Promise.all([queryableLayers(jmv), createMapController(jmv)])
      if (!cancelled) setEnv({ data: new DataService(layers, settings.guardrails, masker), masker, map })
    })().catch(() => {
      if (!cancelled) setEnv({ data: new DataService([], settings.guardrails, masker), masker, map: null })
    }).finally(() => { if (!cancelled) setEnvLoading(false) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jmv, guardKey, mapWidgetId])

  // Undo the assistant's map changes when the environment is replaced or the widget closes.
  React.useEffect(() => () => { void env?.map?.reset() }, [env])

  const problems = validateProvider(settings.provider)
  const needKey = keyRequired(settings.provider) && !apiKey

  const orchestrator = React.useMemo(() => {
    if (!env || problems.length || needKey) return null
    const state: any = getAppStore().getState()
    const adapter = createAdapter({ settings: settings.provider, apiKey, appTitle: state?.appConfig?.attributes?.title })
    return new Orchestrator({
      adapter,
      settings,
      data: env.data,
      masker: env.masker,
      map: env.map,
      vizText,
      promptVars: {
        appTitle: String(state?.appConfig?.attributes?.title ?? ''),
        date: new Date().toISOString().slice(0, 10),
        userName: state?.user?.fullName ?? state?.user?.username ?? '',
        locale: props.intl?.locale
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env, apiKey, JSON.stringify(settings), problems.length, needKey, vizText])

  // A new orchestrator means a new conversation.
  React.useEffect(() => { setMessages([]); setRequests([]) }, [orchestrator])

  React.useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  React.useEffect(() => () => { abortRef.current?.abort() }, [])

  const ask = React.useCallback((text: string, ok: string) => new Promise<boolean>(resolve => setConfirm({ text, ok, resolve })), [])

  const answer = (v: boolean): void => {
    confirm?.resolve(v)
    setConfirm(null)
  }

  const describeAction = (name: string, args: Record<string, unknown>): string => {
    let layer = ''
    try { if (args.layer && env) layer = env.data.getLayer(args.layer).title } catch { /* ignore */ }
    return `${name.replace(/_/g, ' ')}${layer ? ` (${layer})` : ''}`
  }

  const piiLabel = (kinds: PiiKind[]): string => kinds.map(k => (k === 'ic_number' ? t('piiIc') : k === 'phone' ? t('piiPhone') : t('piiEmail'))).join(', ')

  const statusNotice = (out: TurnOutcome): UiMessage | null => {
    const n = (text: string, error = false): UiMessage => ({ id: uid(), role: 'notice', text, tools: [], error })
    switch (out.status) {
      case 'blocked': return null
      case 'tool_limit': return n(t('statusToolLimit'))
      case 'turn_limit': return n(t('statusTurnLimit'), true)
      case 'rate_limited': return n(t('statusRateLimited', { seconds: out.waitSeconds ?? 60 }), true)
      case 'refusal': return n(t('statusRefusal'), true)
      case 'truncated': return n(t('statusTruncated'), true)
      case 'stopped': return n(t('statusStopped'))
      case 'error': return n(t('statusError', { message: out.error ?? '' }), true)
      default: return null
    }
  }

  const send = async (raw: string): Promise<void> => {
    const text = raw.trim()
    if (!text || !orchestrator || busy) return
    const asstId = uid()
    const userMsg: UiMessage = { id: uid(), role: 'user', text, tools: [] }
    setInput('')
    setMessages(ms => [...ms, userMsg, { id: asstId, role: 'assistant', text: '', tools: [] }])
    const update = (fn: (m: UiMessage) => UiMessage): void => setMessages(ms => ms.map(m => (m.id === asstId ? fn(m) : m)))
    const ac = new AbortController()
    abortRef.current = ac
    setBusy(true)
    let out: TurnOutcome
    try {
      out = await orchestrator.send(text, {
        onText: tx => update(m => ({ ...m, text: tx })),
        onTool: ev => update(m => {
          const i = m.tools.findIndex(x => x.id === ev.id)
          const tools = i < 0 ? [...m.tools, ev] : m.tools.map((x, j) => (j === i ? ev : x))
          return { ...m, tools }
        }),
        onRequest: body => setRequests(r => [...r.slice(-19), JSON.parse(JSON.stringify(body))]),
        confirmAction: async (name, args) => await ask(t('confirmAction', { action: describeAction(name, args) }), t('allow')),
        confirmPii: async kinds => await ask(t('confirmPii', { kinds: piiLabel(kinds) }), t('sendAnyway'))
      }, ac.signal)
    } catch (e: any) {
      out = { status: 'error', text: '', error: e?.message ?? 'unknown' }
    } finally {
      setBusy(false)
      abortRef.current = null
    }
    if (out.status === 'pii_cancelled') {
      setMessages(ms => ms.filter(m => m.id !== asstId && m.id !== userMsg.id))
      setInput(text)
      return
    }
    const notice = statusNotice(out)
    setMessages(ms => {
      const next = ms.map(m => (m.id === asstId ? { ...m, text: out.text || m.text } : m))
        .filter(m => !(m.id === asstId && !m.text && !m.tools.length))
      return notice ? [...next, notice] : next
    })
  }

  const saveKey = (key: string, remember: boolean): void => {
    try {
      if (remember) window.sessionStorage.setItem(storageKey, key)
      else window.sessionStorage.removeItem(storageKey)
    } catch { /* storage may be blocked */ }
    setApiKey(key)
  }

  const forgetKey = (): void => {
    abortRef.current?.abort()
    try { window.sessionStorage.removeItem(storageKey) } catch { /* ignore */ }
    setApiKey('')
  }

  const newChat = (): void => {
    abortRef.current?.abort()
    orchestrator?.reset()
    setMessages([])
    setRequests([])
  }

  const welcome = settings.ui.welcomeMessage.trim() || t('welcome')

  let body: React.ReactNode
  if (problems.length) {
    body = <div className='ai-center'>{t('configProblem', { problems: problems.map(p => t(p)).join(', ') })}</div>
  } else if (needKey) {
    body = <KeyPrompt provider={providerName} t={t} onSave={saveKey} />
  } else if (mapWidgetId && (!env || envLoading)) {
    body = <div className='ai-center' role='status'>{t('loadingMap')}</div>
  } else {
    body = (
      <React.Fragment>
        <div className='ai-list' ref={listRef} aria-live='polite' aria-busy={busy}>
          {messages.length === 0 && (
            <React.Fragment>
              <div className='ai-msg assistant'><Markdown text={welcome} /></div>
              {!mapWidgetId && <div className='ai-msg notice'>{t('noMap')}</div>}
              {mapWidgetId && env && env.data.layers.length === 0 && <div className='ai-msg notice'>{t('noLayers')}</div>}
              {settings.ui.suggestedPrompts.length > 0 && (
                <div className='ai-suggest'>
                  {settings.ui.suggestedPrompts.filter(s => s.trim()).map((s, i) => <button key={i} type='button' onClick={() => { void send(s) }}>{s}</button>)}
                </div>
              )}
            </React.Fragment>
          )}
          {messages.map(m => (
            <div key={m.id} className={`ai-msg ${m.role}${m.error ? ' error' : ''}${m.tools.some(ev => ev.view) ? ' has-view' : ''}`}>
              <span className='sr-only'>{m.role === 'user' ? t('you') : m.role === 'assistant' ? t('assistant') : ''}</span>
              {m.role === 'assistant' && settings.ui.showToolCards && m.tools.length > 0 && (
                <div className='ai-tools'>{m.tools.map(ev => <ToolCard key={ev.id} ev={ev} t={t} />)}</div>
              )}
              {m.tools.filter(ev => ev.view).map(ev => (ev.view!.kind === 'chart'
                ? <ChartView key={`v${ev.id}`} model={ev.view!.chart} t={t} vizText={vizText} locale={locale} />
                : <InfographicView key={`v${ev.id}`} info={ev.view!.info} t={t} vizText={vizText} locale={locale} />))}
              {m.role === 'assistant' ? (m.text ? <Markdown text={m.text} /> : (busy && !m.tools.length ? <span aria-label={t('toolRunning')}>…</span> : null)) : m.text}
            </div>
          ))}
        </div>
        {confirm && <ConfirmBar text={confirm.text} okLabel={confirm.ok} cancelLabel={t('deny')} onAnswer={answer} />}
        <form className='ai-composer' onSubmit={e => { e.preventDefault(); void send(input) }}>
          <textarea
            rows={1}
            value={input}
            aria-label={t('placeholder')}
            placeholder={t('placeholder')}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void send(input) } }}
          />
          {busy
            ? <button type='button' className='ai-btn ai-secondary' onClick={() => abortRef.current?.abort()}>{t('stop')}</button>
            : <button type='submit' className='ai-btn' disabled={!input.trim() || !orchestrator}>{t('send')}</button>}
        </form>
      </React.Fragment>
    )
  }

  return (
    <div ref={rootRef} className={`ai-assistant jimu-widget${dark ? ' aia-dark' : ''}`}>
      <style>{STYLES}</style>
      {mapWidgetId && <JimuMapViewComponent useMapWidgetId={mapWidgetId} onActiveViewChange={(v: JimuMapView) => setJmv(v ?? null)} />}
      <div className='ai-head'>
        <span className='ai-title'>{t('title')}</span>
        {env?.map && <button type='button' className='ai-link' disabled={busy} onClick={() => { void env.map?.reset() }}>{t('resetMap')}</button>}
        <button type='button' className='ai-link' disabled={!messages.length} onClick={newChat}>{t('newChat')}</button>
        {settings.ui.showInspector && <button type='button' className='ai-link' onClick={() => setShowInspector(true)}>{t('inspector')}</button>}
        {apiKey && keyRequired(settings.provider) && <button type='button' className='ai-link' onClick={forgetKey}>{t('forgetKey')}</button>}
      </div>
      {body}
      {showInspector && <Inspector requests={requests} t={t} onClose={() => setShowInspector(false)} />}
    </div>
  )
}

export default Widget
