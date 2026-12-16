import { React } from 'jimu-core'
import type { ToolEvent } from '../../core/orchestrator/loop'

export type Translate = (id: string, values?: Record<string, any>) => string

export function ToolCard (props: { ev: ToolEvent, t: Translate }): React.ReactElement {
  const { ev, t } = props
  const label = ev.status === 'running' ? t('toolRunning') : ev.status === 'done' ? (ev.summary ?? t('toolDone')) : ev.status === 'declined' ? t('toolDeclined') : `${t('toolError')}: ${ev.error ?? ''}`
  return (
    <details className={`ai-tool ${ev.status}`}>
      <summary>
        <span className='dot' aria-hidden='true' />
        <span><strong>{ev.name}</strong> · {label}</span>
      </summary>
      <pre>{JSON.stringify(ev.args, null, 1)}</pre>
    </details>
  )
}

export function KeyPrompt (props: { provider: string, t: Translate, onSave: (key: string, remember: boolean) => void }): React.ReactElement {
  const { t, provider } = props
  const [key, setKey] = React.useState('')
  const [remember, setRemember] = React.useState(false)
  const submit = (e: React.FormEvent): void => { e.preventDefault(); if (key.trim()) props.onSave(key.trim(), remember) }
  return (
    <form className='ai-key' onSubmit={submit}>
      <strong>{t('keyTitle', { provider })}</strong>
      <small>{t('keyHelp', { provider })}</small>
      <input type='password' autoComplete='off' spellCheck={false} aria-label={t('keyPlaceholder')} placeholder={t('keyPlaceholder')} value={key} onChange={e => setKey(e.target.value)} />
      <label><input type='checkbox' checked={remember} onChange={e => setRemember(e.target.checked)} /> {t('keyRemember')}</label>
      <div><button type='submit' className='ai-btn' disabled={!key.trim()}>{t('keySave')}</button></div>
    </form>
  )
}

export function Inspector (props: { requests: unknown[], t: Translate, onClose: () => void }): React.ReactElement {
  const { t } = props
  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return (
    <div className='ai-overlay' role='dialog' aria-label={t('inspector')} onKeyDown={e => { if (e.key === 'Escape') props.onClose() }}>
      <div className='ai-head'>
        <span className='ai-title'>{t('inspector')}</span>
        <button ref={ref} type='button' className='ai-link' onClick={props.onClose}>{t('close')}</button>
      </div>
      <div className='ai-list'>
        <small>{t('inspectorNote')}</small>
        {props.requests.length === 0 && <div className='ai-center'>{t('noRequests')}</div>}
        {props.requests.slice().reverse().map((r, i) => (
          <details key={i} open={i === 0}>
            <summary>#{props.requests.length - i}</summary>
            <button type='button' className='ai-link' onClick={() => { void navigator.clipboard?.writeText(JSON.stringify(r, null, 2)) }}>{t('copy')}</button>
            <pre>{JSON.stringify(r, null, 2)}</pre>
          </details>
        ))}
      </div>
    </div>
  )
}

export function ConfirmBar (props: { text: string, okLabel: string, cancelLabel: string, onAnswer: (ok: boolean) => void }): React.ReactElement {
  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return (
    <div className='ai-confirm' role='alertdialog' aria-label={props.text}>
      <div>{props.text}</div>
      <div className='row'>
        <button type='button' className='ai-btn ai-secondary' onClick={() => props.onAnswer(false)}>{props.cancelLabel}</button>
        <button ref={ref} type='button' className='ai-btn' onClick={() => props.onAnswer(true)}>{props.okLabel}</button>
      </div>
    </div>
  )
}
