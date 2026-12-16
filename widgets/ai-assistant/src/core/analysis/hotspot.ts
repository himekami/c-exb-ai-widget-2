/**
 * Hot spot analysis: Getis-Ord Gi* (fixed distance band, binary weights, self included)
 * and global Moran's I with a permutation test.
 *
 * Two modes:
 *  - value mode: each feature carries a numeric value.
 *  - count mode: features are counted in square grid cells (including empty cells inside the
 *    data extent) and the cell counts are analysed.
 *
 * Coordinates are WGS84 lon/lat projected to local metres (equirectangular around the mean
 * latitude); suitable for a city, district or state, not a continent.
 */
import { normTwoSided } from './dist'

export type HotClass = 'hot99' | 'hot95' | 'hot90' | 'ns' | 'cold90' | 'cold95' | 'cold99'

export interface Site { x: number, y: number, value: number }

export interface GiResult {
  z: number[]
  p: number[]
  cls: HotClass[]
  band: number
  neighbours: { min: number, mean: number, max: number }
}

export function toLocalMetres (pts: Array<[number, number]>): { xy: Array<[number, number]>, lat0: number, lon0: number } {
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const lon0 = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const R = 6371008.8
  const kx = Math.cos(lat0 * Math.PI / 180) * Math.PI / 180 * R
  const ky = Math.PI / 180 * R
  return { xy: pts.map(p => [(p[0] - lon0) * kx, (p[1] - lat0) * ky]), lat0, lon0 }
}

export function fromLocalMetres (x: number, y: number, lat0: number, lon0: number): [number, number] {
  const R = 6371008.8
  const kx = Math.cos(lat0 * Math.PI / 180) * Math.PI / 180 * R
  const ky = Math.PI / 180 * R
  return [lon0 + x / kx, lat0 + y / ky]
}

/** Grid hash for neighbour search within a radius. */
class GridIndex {
  private readonly cells = new Map<string, number[]>()
  constructor (private readonly xy: Array<[number, number]>, private readonly size: number) {
    xy.forEach((p, i) => {
      const k = this.key(Math.floor(p[0] / size), Math.floor(p[1] / size))
      let c = this.cells.get(k)
      if (!c) { c = []; this.cells.set(k, c) }
      c.push(i)
    })
  }

  private key (cx: number, cy: number): string { return `${cx},${cy}` }

  within (i: number, radius: number): number[] {
    const [x, y] = this.xy[i]
    const reach = Math.ceil(radius / this.size)
    const cx = Math.floor(x / this.size); const cy = Math.floor(y / this.size)
    const out: number[] = []
    const r2 = radius * radius
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        const c = this.cells.get(this.key(cx + dx, cy + dy))
        if (!c) continue
        for (const j of c) {
          const ex = this.xy[j][0] - x; const ey = this.xy[j][1] - y
          if (ex * ex + ey * ey <= r2) out.push(j)
        }
      }
    }
    return out
  }

  nearest (i: number, maxRadius: number): number {
    let radius = this.size
    while (radius <= maxRadius * 2) {
      const cand = this.within(i, radius).filter(j => j !== i)
      if (cand.length) {
        let best = Infinity
        for (const j of cand) {
          const d = Math.hypot(this.xy[j][0] - this.xy[i][0], this.xy[j][1] - this.xy[i][1])
          if (d < best) best = d
        }
        return best
      }
      radius *= 2
    }
    return Infinity
  }
}

/** Default band: distance at which every site has at least one neighbour, capped at the 95th percentile of nearest-neighbour distances when outliers would make it huge. */
export function defaultBand (xy: Array<[number, number]>): number {
  const n = xy.length
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
  for (const [x, y] of xy) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  const diag = Math.hypot(maxX - minX, maxY - minY) || 1
  const cell = Math.max(diag / Math.sqrt(n), 1e-6)
  const idx = new GridIndex(xy, cell)
  const nn = xy.map((_, i) => idx.nearest(i, diag)).filter(Number.isFinite).sort((a, b) => a - b)
  if (!nn.length) return diag / 10
  const max = nn[nn.length - 1]
  const p95 = nn[Math.floor(0.95 * (nn.length - 1))]
  const band = max > diag / 4 ? p95 : max
  return Math.max(band, 1e-6) * 1.0001
}

/** Neighbour lists (CSR) within the band, self excluded. */
export function neighbours (xy: Array<[number, number]>, band: number): { start: Int32Array, idx: Int32Array } {
  const grid = new GridIndex(xy, band)
  const start = new Int32Array(xy.length + 1)
  const all: number[] = []
  for (let i = 0; i < xy.length; i++) {
    start[i] = all.length
    for (const j of grid.within(i, band)) if (j !== i) all.push(j)
  }
  start[xy.length] = all.length
  return { start, idx: Int32Array.from(all) }
}

export function classify (z: number, p: number): HotClass {
  if (!Number.isFinite(z)) return 'ns'
  const hot = z > 0
  if (p <= 0.01) return hot ? 'hot99' : 'cold99'
  if (p <= 0.05) return hot ? 'hot95' : 'cold95'
  if (p <= 0.10) return hot ? 'hot90' : 'cold90'
  return 'ns'
}

export function giStar (values: number[], nb: { start: Int32Array, idx: Int32Array }, band: number): GiResult {
  const n = values.length
  const xbar = values.reduce((s, v) => s + v, 0) / n
  const s = Math.sqrt(Math.max(0, values.reduce((acc, v) => acc + v * v, 0) / n - xbar * xbar))
  const z: number[] = new Array(n); const p: number[] = new Array(n); const cls: HotClass[] = new Array(n)
  let nmin = Infinity; let nmax = 0; let nsum = 0
  for (let i = 0; i < n; i++) {
    let sum = values[i]; let w = 1
    for (let k = nb.start[i]; k < nb.start[i + 1]; k++) { sum += values[nb.idx[k]]; w++ }
    nmin = Math.min(nmin, w - 1); nmax = Math.max(nmax, w - 1); nsum += w - 1
    const denom = s * Math.sqrt(Math.max(0, (n * w - w * w) / (n - 1)))
    z[i] = denom > 0 ? (sum - xbar * w) / denom : 0
    p[i] = normTwoSided(z[i])
    cls[i] = classify(z[i], p[i])
  }
  return { z, p, cls, band, neighbours: { min: nmin, mean: nsum / n, max: nmax } }
}

/** Deterministic PRNG so repeated runs give the same p-value. */
export function mulberry32 (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function moransI (values: number[], nb: { start: Int32Array, idx: Int32Array }, permutations = 99, seed = 12345): { I: number, expected: number, z: number, p: number } {
  const n = values.length
  const xbar = values.reduce((s, v) => s + v, 0) / n
  const dev = Float64Array.from(values, v => v - xbar)
  const m2 = dev.reduce((s, v) => s + v * v, 0)
  const s0 = nb.idx.length
  if (s0 === 0 || m2 === 0) return { I: NaN, expected: -1 / (n - 1), z: NaN, p: NaN }
  const stat = (d: Float64Array): number => {
    let acc = 0
    for (let i = 0; i < n; i++) {
      let local = 0
      for (let k = nb.start[i]; k < nb.start[i + 1]; k++) local += d[nb.idx[k]]
      acc += d[i] * local
    }
    return (n / s0) * acc / m2
  }
  const I = stat(dev)
  const rand = mulberry32(seed)
  const perm = Float64Array.from(dev)
  const sims: number[] = []
  for (let k = 0; k < permutations; k++) {
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t }
    sims.push(stat(perm))
  }
  const mean = sims.reduce((s, v) => s + v, 0) / sims.length
  const sd = Math.sqrt(sims.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, sims.length - 1))
  const extreme = sims.filter(v => Math.abs(v - mean) >= Math.abs(I - mean)).length
  return { I, expected: -1 / (n - 1), z: sd > 0 ? (I - mean) / sd : NaN, p: (extreme + 1) / (permutations + 1) }
}

export interface Cell { col: number, row: number, count: number, cx: number, cy: number }

/** Count points in square cells covering their extent (empty cells included). */
export function gridCounts (xy: Array<[number, number]>, cellSize?: number): { cells: Cell[], size: number, cellOf: number[] } {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
  for (const [x, y] of xy) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  const w = Math.max(maxX - minX, 1); const h = Math.max(maxY - minY, 1)
  // Default: about 30 cells across the longer side, at most 10,000 cells.
  let size = cellSize && cellSize > 0 ? cellSize : Math.max(w, h) / 30
  while ((Math.ceil(w / size) + 1) * (Math.ceil(h / size) + 1) > 10000) size *= 1.5
  const cols = Math.ceil(w / size) + 1; const rows = Math.ceil(h / size) + 1
  const counts = new Array(cols * rows).fill(0)
  const cellOf = xy.map(([x, y]) => {
    const c = Math.floor((x - minX) / size); const r = Math.floor((y - minY) / size)
    const k = r * cols + c
    counts[k]++
    return k
  })
  const cells: Cell[] = counts.map((count, k) => {
    const col = k % cols; const row = Math.floor(k / cols)
    return { col, row, count, cx: minX + (col + 0.5) * size, cy: minY + (row + 0.5) * size }
  })
  return { cells, size, cellOf }
}

export function summarise (cls: HotClass[]): Record<HotClass, number> {
  const out: Record<HotClass, number> = { hot99: 0, hot95: 0, hot90: 0, ns: 0, cold90: 0, cold95: 0, cold99: 0 }
  for (const c of cls) out[c]++
  return out
}
