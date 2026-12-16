/**
 * Chart and infographic cards. Charts are drawn from the core's SVG node tree:
 * React renders it for display (theme-aware CSS colours), and the same tree is
 * serialised with light colours for SVG/PNG export.
 */
import { React } from 'jimu-core'
import type { SvgNode } from '../../core/viz/svg'
import { toSvgString } from '../../core/viz/svg'
import { CSS_INK, LIGHT_INK, chartTable, renderChart, toCsv } from '../../core/viz/render'
import { formatValue, formatNumber } from '../../core/viz/format'
import type { ChartModel } from '../../core/viz/chart'
import type { InfographicModel } from '../../core/viz/infographic'
import type { VizText } from '../../core/viz/text'
import { Markdown } from './markdown'
import type { Translate } from './parts'
import { STYLES } from '../styles'

const TABLE_ROWS = 200

// ---------------------------------------------------------------- SVG tree -> React

function propName (k: string): string {
  if (k === 'class') return 'className'
  if (k === 'tabindex') return 'tabIndex'
  if (k.startsWith('data-') || k.startsWith('aria-') || k === 'xmlns') return k
  return k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
}

function toReact (node: SvgNode | string, key?: number): React.ReactNode {
  if (typeof node === 'string') return node
  const props: Record<string, unknown> = { key }
  for (const [k, v] of Object.entries(node.attrs)) if (v !== undefined) props[propName(k)] = v
  return React.createElement(node.tag, props, ...node.children.map((c, i) => toReact(c, i)))
}

// ---------------------------------------------------------------- downloads

function fileName (title: string, ext: string): string {
  const base = title.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60).toLowerCase()
  return `${base || 'chart'}.${ext}`
}

function download (blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function svgToPng (svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('png'))), 'image/png'))
}

// ---------------------------------------------------------------- chart card

interface Tip { lines: string[], x: number, y: number }

export function ChartView (props: { model: ChartModel, t: Translate, vizText: VizText, locale: string, toolbar?: boolean }): React.ReactElement {
  const { model, t, vizText, locale } = props
  const [tip, setTip] = React.useState<Tip | null>(null)
  const [table, setTable] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const wrap = React.useRef<HTMLDivElement>(null)
  const rendered = React.useMemo(() => renderChart(model, CSS_INK, locale, vizText), [model, locale, vizText])
  const svgEl = React.useMemo(() => {
    const root = { ...rendered.svg, attrs: { ...rendered.svg.attrs, width: '100%', height: undefined, class: 'aia-svg' } }
    return toReact(root)
  }, [rendered])
  const tbl = React.useMemo(() => chartTable(model, locale), [model, locale])

  const show = (el: Element | null, x?: number, y?: number): void => {
    const box = wrap.current?.getBoundingClientRect()
    const target = el?.closest('[data-tip]')
    if (!box || !target || !wrap.current?.contains(target)) { setTip(null); return }
    const r = target.getBoundingClientRect()
    setTip({ lines: (target.getAttribute('data-tip') ?? '').split('\n'), x: (x ?? r.left + r.width / 2) - box.left, y: (y ?? r.top) - box.top })
  }

  const exportSvg = (): string => toSvgString(renderChart(model, LIGHT_INK, locale, vizText).svg)
  const run = (fn: () => Promise<void> | void): void => {
    setFailed(false)
    Promise.resolve().then(fn).catch(() => setFailed(true))
  }

  return (
    <figure className='aia-chart' aria-label={model.title}>
      {props.toolbar !== false && (
        <div className='aia-toolbar'>
          <button type='button' className='ai-link' aria-pressed={table} onClick={() => setTable(v => !v)}>{table ? t('chartShowChart') : t('chartShowTable')}</button>
          <span className='aia-grow' />
          <button type='button' className='ai-link' aria-label={t('downloadAs', { format: 'SVG' })} onClick={() => run(() => download(new Blob([exportSvg()], { type: 'image/svg+xml' }), fileName(model.title, 'svg')))}>SVG</button>
          <button type='button' className='ai-link' aria-label={t('downloadAs', { format: 'PNG' })} onClick={() => run(async () => download(await svgToPng(exportSvg(), rendered.width, rendered.height), fileName(model.title, 'png')))}>PNG</button>
          <button type='button' className='ai-link' aria-label={t('downloadAs', { format: 'CSV' })} onClick={() => run(() => download(new Blob(['﻿' + toCsv(tbl.headers, tbl.raw)], { type: 'text/csv;charset=utf-8' }), fileName(model.title, 'csv')))}>CSV</button>
        </div>
      )}
      {failed && <div className='aia-note error' role='alert'>{t('downloadFailed')}</div>}
      {table
        ? (
          <div className='aia-table-wrap'>
            <table className='md-table'>
              <caption>{model.title}</caption>
              <thead><tr>{tbl.headers.map((hd, i) => <th key={i} scope='col'>{hd}</th>)}</tr></thead>
              <tbody>{tbl.rows.slice(0, TABLE_ROWS).map((r, i) => <tr key={i}>{r.map((c, j) => (j === 0 && model.type !== 'scatter' ? <th key={j} scope='row'>{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody>
            </table>
            {tbl.raw.length > TABLE_ROWS && <div className='aia-note'>{t('tableLimited', { shown: TABLE_ROWS, total: tbl.raw.length })}</div>}
          </div>
          )
        : (
          <div
            ref={wrap}
            className='aia-plot'
            onPointerMove={e => show(e.target as Element, e.clientX, e.clientY)}
            onPointerLeave={() => setTip(null)}
            onFocus={e => show(e.target as Element)}
            onBlur={() => setTip(null)}
          >
            {svgEl}
            {tip && (
              <div className='aia-tip' role='status' style={{ left: Math.max(4, tip.x), top: tip.y }}>
                {tip.lines.map((ln, i) => {
                  const k = ln.lastIndexOf(': ')
                  if (i === 0 || k < 0) return <div key={i} className='aia-tip-head'>{ln}</div>
                  return <div key={i}><strong>{ln.slice(k + 2)}</strong> <span>{ln.slice(0, k)}</span></div>
                })}
              </div>
            )}
          </div>
          )}
    </figure>
  )
}

// ---------------------------------------------------------------- infographic card

const EXPORT_CSS = `body{margin:0;background:#f9f9f9}
.ai-assistant.aia-export{height:auto;display:block;max-width:760px;margin:24px auto;padding:20px;border-radius:8px}
.aia-export .aia-toolbar,.aia-export .aia-tip{display:none!important}`

export function InfographicView (props: { info: InfographicModel, t: Translate, vizText: VizText, locale: string }): React.ReactElement {
  const { info, t, vizText, locale } = props
  const ref = React.useRef<HTMLDivElement>(null)
  const [failed, setFailed] = React.useState(false)

  const exportHtml = (): void => {
    try {
      const node = ref.current?.cloneNode(true) as HTMLElement | undefined
      if (!node) throw new Error('nothing to export')
      node.querySelectorAll('.aia-toolbar, .aia-tip, button').forEach(el => el.remove())
      const title = document.createElement('title')
      title.textContent = info.title
      const html = `<!DOCTYPE html><html lang="${locale.replace(/[^\w-]/g, '')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${title.outerHTML}<style>${STYLES}${EXPORT_CSS}</style></head><body><div class="ai-assistant aia-export">${node.outerHTML}</div></body></html>`
      download(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName(info.title, 'html'))
      setFailed(false)
    } catch { setFailed(true) }
  }

  return (
    <section className='aia-info' aria-label={info.title}>
      <div className='aia-toolbar'>
        <span className='aia-grow' />
        <button type='button' className='ai-link' onClick={exportHtml}>{t('downloadHtml')}</button>
      </div>
      {failed && <div className='aia-note error' role='alert'>{t('downloadFailed')}</div>}
      <div ref={ref} className='aia-info-body'>
        <h3 className='aia-info-title'>{info.title}</h3>
        {info.subtitle && <div className='aia-info-sub'>{info.subtitle}</div>}
        {info.kpis.length > 0 && (
          <div className='aia-kpis'>
            {info.kpis.map((k, i) => (
              <div key={i} className='aia-kpi'>
                <div className='aia-kpi-label'>{k.label}</div>
                <div className='aia-kpi-value'>{typeof k.value === 'number' ? formatValue(k.value, k.format, k.unit, locale) : (k.value ?? '–')}</div>
                {k.delta && (
                  <div className='aia-kpi-delta'>
                    <span aria-hidden='true'>{k.delta.value > 0 ? '▲' : k.delta.value < 0 ? '▼' : '■'}</span>{' '}
                    {k.delta.value > 0 ? '+' : ''}{formatNumber(k.delta.value, { compact: false, locale })}{k.delta.label ? ` ${k.delta.label}` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {info.charts.map((c, i) => <ChartView key={i} model={c} t={t} vizText={vizText} locale={locale} />)}
        {info.narrative && <div className='aia-narrative'><Markdown text={info.narrative} /></div>}
        <div className='aia-note'>
          {info.sources.length > 0 && <div>{t('infoSources', { sources: info.sources.join(', ') })}</div>}
          <div>{t('infoComputed')}</div>
          {info.notes.map((n, i) => <div key={i}>{n}</div>)}
        </div>
      </div>
    </section>
  )
}
