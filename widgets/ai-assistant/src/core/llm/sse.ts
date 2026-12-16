/** Minimal Server-Sent Events reader for fetch() response bodies. */

export interface SseEvent { event?: string, data: string }

export async function * readSse (body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let sep: number
      while ((sep = findSeparator(buffer)) >= 0) {
        const raw = buffer.slice(0, sep)
        buffer = buffer.slice(sep).replace(/^(\r\n\r\n|\n\n|\r\r)/, '')
        const ev = parseEvent(raw)
        if (ev) yield ev
      }
    }
    buffer += decoder.decode()
    const ev = parseEvent(buffer)
    if (ev) yield ev
  } finally {
    try { reader.releaseLock() } catch { /* ignore */ }
  }
}

function findSeparator (s: string): number {
  const candidates = [s.indexOf('\n\n'), s.indexOf('\r\n\r\n'), s.indexOf('\r\r')].filter(i => i >= 0)
  return candidates.length ? Math.min(...candidates) : -1
}

function parseEvent (raw: string): SseEvent | null {
  if (!raw.trim()) return null
  let event: string | undefined
  const data: string[] = []
  for (const line of raw.split(/\r\n|\n|\r/)) {
    if (!line || line.startsWith(':')) continue
    const idx = line.indexOf(':')
    const field = idx < 0 ? line : line.slice(0, idx)
    let value = idx < 0 ? '' : line.slice(idx + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  if (!data.length) return null
  return { event, data: data.join('\n') }
}
