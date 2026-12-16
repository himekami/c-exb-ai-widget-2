/**
 * Small, safe Markdown renderer for assistant replies: paragraphs, headings, lists, tables,
 * bold, italic and inline code. Builds React elements only (no HTML injection).
 */
import { React } from 'jimu-core'

type Node = React.ReactNode

function inline (text: string, keyBase: string): Node[] {
  const out: Node[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    const key = `${keyBase}-${i++}`
    if (tok.startsWith('**')) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>)
    else if (tok.startsWith('`')) out.push(<code key={key}>{tok.slice(1, -1)}</code>)
    else out.push(<em key={key}>{tok.slice(1, -1)}</em>)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function isTableSep (line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
}

function cells (line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
}

export function Markdown (props: { text: string }): React.ReactElement {
  const lines = props.text.replace(/\r\n/g, '\n').split('\n')
  const blocks: Node[] = []
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const key = `b${k++}`
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (h) {
      blocks.push(<p key={key} className='md-h'><strong>{inline(h[2], key)}</strong></p>)
      i++
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i++ }
      blocks.push(
        <div key={key} className='md-table-wrap'>
          <table className='md-table'>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `${key}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
      continue
    }
    const ordered = /^\s*\d+[.)]\s+/.test(line)
    if (ordered || /^\s*[-*•]\s+/.test(line)) {
      const items: string[] = []
      const re = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/
      while (i < lines.length && re.test(lines[i])) { items.push(lines[i].replace(re, '')); i++ }
      const lis = items.map((it, j) => <li key={j}>{inline(it, `${key}i${j}`)}</li>)
      blocks.push(ordered ? <ol key={key}>{lis}</ol> : <ul key={key}>{lis}</ul>)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) { para.push(lines[i]); i++ }
    blocks.push(<p key={key}>{para.flatMap((p, j) => (j ? [<br key={`br${j}`} />, ...inline(p, `${key}p${j}`)] : inline(p, `${key}p${j}`)))}</p>)
  }
  return <div className='md'>{blocks}</div>
}
