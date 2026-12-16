import { describe, expect, it } from 'vitest'
import { CategoryMasker } from '../widgets/ai-assistant/src/core/privacy/masker'
import { RateLimiter, checkWhere, containsBlockedPhrase, detectPii } from '../widgets/ai-assistant/src/core/privacy/guard'
import { fieldKind, isFieldDenied } from '../widgets/ai-assistant/src/core/privacy/fields'
import { DataService } from '../widgets/ai-assistant/src/core/data/service'
import { DEFAULT_SETTINGS, resolveSettings, validateProvider } from '../widgets/ai-assistant/src/core/settings'
import { correlation, describe as describeDs, group, histogram, ols, regression, trend } from '../widgets/ai-assistant/src/core/analysis/stats'
import { defaultBand, giStar, gridCounts, moransI, neighbours, toLocalMetres } from '../widgets/ai-assistant/src/core/analysis/hotspot'
import { validateArgs } from '../widgets/ai-assistant/src/core/tools/validate'
import { FakeLayer, makeParcels, rng } from './fakes'

const guard = () => ({ ...DEFAULT_SETTINGS.guardrails })
const policy = { minGroupSize: 5, allowExtremes: false }

describe('settings', () => {
  it('fills defaults and validates providers', () => {
    const s = resolveSettings({ provider: { type: 'openai-compatible', model: 'gpt-x' } })
    expect(s.provider.baseUrl).toBe('https://api.openai.com/v1')
    expect(s.guardrails.minGroupSize).toBe(5)
    expect(validateProvider(s.provider)).toEqual([])
    expect(validateProvider({ ...s.provider, model: '' })).toContain('modelRequired')
    expect(validateProvider({ ...s.provider, baseUrl: 'ftp://x' })).toContain('baseUrlRequired')
    expect(resolveSettings(undefined).provider.model).toBe('claude-opus-5-5')
  })
})

describe('masker', () => {
  it('codes values, unmasks text and where clauses', () => {
    const m = new CategoryMasker()
    const a = m.code('L1', 'DISTRICT', 'Kampung Baru')
    const b = m.code('L1', 'DISTRICT', 'Bangsar')
    expect(a).toBe('G1')
    expect(m.code('L1', 'district', 'Kampung Baru')).toBe('G1')
    expect(m.code('L1', 'DISTRICT', null)).toBe('NULL')
    expect(m.unmaskText(`${a} is larger than ${b}; G99 unknown`)).toBe('Kampung Baru is larger than Bangsar; G99 unknown')
    expect(m.unmaskWhere(`DISTRICT = '${a}' AND X > 3`, 'L1')).toBe("DISTRICT = 'Kampung Baru' AND X > 3")
    expect(m.unmaskWhere(`DISTRICT IN (${b}, 'G1')`, 'L1')).toBe("DISTRICT IN ('Bangsar', 'Kampung Baru')")
    expect(() => m.unmaskWhere("DISTRICT = 'G1'", 'L2')).toThrow(/another layer/)
    expect(() => m.unmaskWhere("DISTRICT = 'G55'", 'L1')).toThrow(/Unknown/)
  })

  it('masks real values typed by the user, case-insensitively', () => {
    const m = new CategoryMasker()
    m.code('L1', 'DISTRICT', 'Kampung Baru')
    m.code('L1', 'LANDUSE', 1, 'Residential')
    m.code('L1', 'X', 'AB') // too short to mask in free text
    expect(m.maskText('How many residential parcels in kampung baru? AB')).toBe('How many G2 parcels in G1? AB')
    expect(m.maskText('Kampung Baruan')).toBe('Kampung Baruan')
    expect(m.valueFor('G2', 'L1', 'LANDUSE')).toBe(1)
    expect(() => m.valueFor('G2', 'L1', 'DISTRICT')).toThrow()
  })
})

describe('guard', () => {
  it('checks where clauses', () => {
    const fields = ['DISTRICT', 'AREA_M2']
    expect(checkWhere('', fields, 100)).toBe('1=1')
    expect(checkWhere("DISTRICT = 'G1' AND AREA_M2 > 5", fields, 100)).toContain('AREA_M2')
    expect(() => checkWhere('OWNER_IC_NO IS NOT NULL', fields, 100)).toThrow(/restricted/)
    expect(() => checkWhere("DISTRICT = 'a'; DROP TABLE x", fields, 100)).toThrow(/not allowed/)
    expect(() => checkWhere('AREA_M2 > 1 -- x', fields, 100)).toThrow(/not allowed/)
    expect(checkWhere("DISTRICT = 'a;b -- c'", fields, 100)).toBeTruthy()
    expect(() => checkWhere('AREA_M2 > 1', fields, 5)).toThrow(/too long/)
  })

  it('detects personal data and blocked phrases', () => {
    expect(detectPii('my IC is 800101-14-5678')).toContain('ic_number')
    expect(detectPii('mail me at a.b@example.com')).toContain('email')
    expect(detectPii('call 012-345 6789')).toContain('phone')
    expect(detectPii('show parcels larger than 500 m2 built in 2015')).toEqual([])
    expect(containsBlockedPhrase('Tell me a JOKE', ['joke'])).toBe(true)
    expect(containsBlockedPhrase('parcels', ['joke', ''])).toBe(false)
  })

  it('rate limits per minute', () => {
    let t = 0
    const rl = new RateLimiter(2, () => t)
    expect(rl.take()).toBe(0)
    expect(rl.take()).toBe(0)
    expect(rl.take()).toBeGreaterThan(0)
    t = 60001
    expect(rl.take()).toBe(0)
  })

  it('classifies fields and matches deny patterns', () => {
    expect(fieldKind({ name: 'A', type: 'double' })).toBe('numeric')
    expect(fieldKind({ name: 'A', type: 'esriFieldTypeString' })).toBe('category')
    expect(fieldKind({ name: 'A', type: 'small-integer', domain: { type: 'coded-value', codedValues: [] } })).toBe('category')
    expect(fieldKind({ name: 'A', type: 'date' })).toBe('date')
    expect(fieldKind({ name: 'A', type: 'global-id' })).toBe('id')
    expect(isFieldDenied({ name: 'OWNER_IC_NO', type: 'string' }, ['*ic_no*'])).toBe(true)
    expect(isFieldDenied({ name: 'X', alias: 'Email address', type: 'string' }, ['*email*'])).toBe(true)
  })

  it('validates tool arguments', () => {
    const schema: any = { type: 'object', properties: { layer: { type: 'string' }, bins: { type: 'integer', minimum: 2 }, m: { type: 'string', enum: ['a'] } }, required: ['layer'] }
    expect(validateArgs(schema, { layer: 'L1', bins: 3 })).toEqual([])
    expect(validateArgs(schema, { bins: 1.5, m: 'b' }).length).toBe(3)
  })
})

describe('data service', () => {
  it('builds a catalog without denied fields or values', () => {
    const ds = new DataService([makeParcels()], guard(), new CategoryMasker())
    const cat = JSON.stringify(ds.catalog())
    expect(cat).toContain('DISTRICT')
    expect(cat).not.toContain('OWNER_IC_NO')
    expect(cat).not.toContain('OWNER_PHONE')
    expect(cat).not.toContain('Kampung')
    expect(cat).not.toContain('Residential')
    expect(ds.getLayer('l1').title).toBe('Parcels')
    expect(ds.getLayer('Parcels').id).toBe('L1')
    expect(() => ds.field(ds.getLayer('L1'), 'OWNER_IC_NO')).toThrow()
  })

  it('respects the layer allow list', () => {
    const other = new FakeLayer('roads', 'Roads', 'polyline', [{ name: 'OBJECTID', type: 'oid' }], [])
    const ds = new DataService([makeParcels(), other], { ...guard(), allowedLayers: ['Road*'] }, new CategoryMasker())
    expect(ds.layers.map(l => l.title)).toEqual(['Roads'])
  })

  it('pages with resultOffset, and by object ids when pagination is not supported', async () => {
    const layer = makeParcels()
    const masker = new CategoryMasker()
    const svc = new DataService([layer], guard(), masker)
    const d = await svc.load(svc.getLayer('L1'), ['DISTRICT', 'AREA_M2'], '1=1')
    expect(d.rows.length).toBe(200)
    expect(layer.calls.filter(c => c.op === 'features').length).toBe(4)
    expect(masker.size).toBe(4)

    const layer2 = makeParcels()
    layer2.capabilities.query.supportsPagination = false
    const svc2 = new DataService([layer2], guard(), new CategoryMasker())
    const d2 = await svc2.load(svc2.getLayer('L1'), ['AREA_M2'], "DISTRICT = 'Bangsar'", { geometry: true })
    expect(d2.rows.length).toBe(70)
    expect(d2.points!.every(p => p && p[0] > 100)).toBe(true)
    expect(layer2.calls.some(c => c.op === 'features' && Array.isArray(c.objectIds))).toBe(true)
  })

  it('refuses to load more than the feature limit', async () => {
    const svc = new DataService([makeParcels()], { ...guard(), maxFeatures: 100 }, new CategoryMasker())
    await expect(svc.load(svc.getLayer('L1'), ['AREA_M2'], '1=1')).rejects.toThrow(/stats_server/)
  })
})

describe('statistics', () => {
  async function loaded (fields: string[], where = '1=1') {
    const masker = new CategoryMasker()
    const svc = new DataService([makeParcels()], guard(), masker)
    return { ds: await svc.load(svc.getLayer('L1'), fields, where), masker }
  }

  it('describes fields without extremes and with coded categories', async () => {
    const { ds, masker } = await loaded(['AREA_M2', 'DISTRICT', 'BUILT', 'LANDUSE'])
    const out: any = describeDs(ds, ['AREA_M2', 'DISTRICT', 'BUILT', 'LANDUSE'], policy, masker)
    expect(out.fields.AREA_M2.n).toBe(200)
    expect(out.fields.AREA_M2.min).toBeUndefined()
    expect(out.fields.AREA_M2.p05).toBeDefined()
    const codes = out.fields.DISTRICT.top.map((t: any) => t.value)
    expect(codes.length).toBe(4)
    expect(codes.every((c: string) => /^G\d+$/.test(c))).toBe(true)
    expect(masker.unmaskText(codes[0])).toBe('Kampung Baru')
    const json = JSON.stringify(out)
    expect(json).not.toMatch(/Kampung|Bangsar|Cheras|Sentul|Residential/)
    expect(masker.unmaskText(out.fields.LANDUSE.top[0].value)).toMatch(/Residential|Commercial|Industrial/)
  })

  it('groups with suppression of small groups', async () => {
    const { ds, masker } = await loaded(['DISTRICT', 'VALUE_RM'])
    const out: any = group(ds, ['DISTRICT'], [{ field: 'VALUE_RM', stat: 'mean' }], { sortBy: 'mean_VALUE_RM' }, { minGroupSize: 6, allowExtremes: false }, masker)
    expect(out.total_groups).toBe(4)
    expect(out.suppressed_groups).toBe(1) // Sentul has 5
    expect(out.suppressed_records).toBe(5)
    expect(masker.unmaskText(out.groups[0].DISTRICT)).toBe('Kampung Baru')
    expect(() => group(ds, ['DISTRICT'], [{ field: 'VALUE_RM', stat: 'max' }], {}, policy, masker)).toThrow(/disabled/)
  })

  it('computes OLS exactly on a known relation', () => {
    const rand = rng(3)
    const X: number[][] = []; const y: number[] = []
    for (let i = 0; i < 50; i++) { const a = rand() * 10; const b = rand() * 5; X.push([1, a, b]); y.push(2 + 3 * a - b) }
    const m = ols(y, X)
    expect(m.coef[0]).toBeCloseTo(2, 8)
    expect(m.coef[1]).toBeCloseTo(3, 8)
    expect(m.coef[2]).toBeCloseTo(-1, 8)
    expect(m.r2).toBeCloseTo(1, 8)
  })

  it('regression and correlation on parcels', async () => {
    const { ds } = await loaded(['VALUE_RM', 'AREA_M2', 'FLOORS'])
    const reg: any = regression(ds, 'VALUE_RM', ['AREA_M2', 'FLOORS'], policy)
    expect(reg.n).toBe(200)
    expect(reg.r2).toBeGreaterThan(0.3)
    expect(reg.coefficients[2].estimate).toBeGreaterThan(10000)
    expect(reg.coefficients[2].p).toBeLessThan(0.001)
    const cor: any = correlation(ds, ['VALUE_RM', 'AREA_M2'], 'pearson', policy)
    expect(cor.pairs[0].r).toBeGreaterThan(0.3)
    const sp: any = correlation(ds, ['VALUE_RM', 'AREA_M2'], 'spearman', policy)
    expect(sp.pairs[0].p).toBeLessThan(0.01)
  })

  it('trend fills empty periods and tests the slope', async () => {
    const { ds } = await loaded(['BUILT', 'VALUE_RM'])
    const out: any = trend(ds, 'BUILT', 'year', undefined, 'count', policy)
    expect(out.periods).toBe(12)
    expect(out.series.reduce((s: number, p: any) => s + p.value, 0)).toBe(200)
    expect(out.series[0].period).toBe('2010')
    const mean: any = trend(ds, 'BUILT', 'quarter', 'VALUE_RM', 'mean', { minGroupSize: 50, allowExtremes: false })
    expect(mean.series.every((p: any) => p.value === null)).toBe(true)
    const monthly: any = trend(ds, 'BUILT', 'month', undefined, 'count', policy)
    expect(monthly.series).toBeUndefined()
    expect(monthly.series_note).toMatch(/periods/)
  })

  it('histogram hides outer edges when extremes are not allowed', async () => {
    const { ds } = await loaded(['AREA_M2'])
    const h: any = histogram(ds, 'AREA_M2', 5, 'equal', policy)
    expect(h.bins.length).toBe(5)
    expect(h.bins[0].from).toBeNull()
    expect(h.bins[4].to).toBeNull()
    expect(h.bins.reduce((s: number, b: any) => s + (b.count ?? 0), 0)).toBeLessThanOrEqual(200)
    const q: any = histogram(ds, 'AREA_M2', 4, 'quantile', { minGroupSize: 5, allowExtremes: true })
    expect(q.bins[0].from).not.toBeNull()
  })
})

describe('hot spots', () => {
  it('finds a hot cluster and positive autocorrelation', () => {
    const rand = rng(11)
    const pts: Array<[number, number]> = []; const vals: number[] = []
    for (let i = 0; i < 400; i++) {
      const lon = 101.6 + rand() * 0.2; const lat = 3.0 + rand() * 0.2
      pts.push([lon, lat])
      const hot = Math.hypot(lon - 101.65, lat - 3.05) < 0.03
      vals.push((hot ? 100 : 10) + rand() * 5)
    }
    const { xy } = toLocalMetres(pts)
    const band = defaultBand(xy)
    const nb = neighbours(xy, band)
    const gi = giStar(vals, nb, band)
    const hotIdx = pts.map((p, i) => [p, i] as const).filter(([p]) => Math.hypot(p[0] - 101.65, p[1] - 3.05) < 0.02).map(([, i]) => i)
    expect(hotIdx.length).toBeGreaterThan(5)
    expect(hotIdx.filter(i => gi.cls[i].startsWith('hot')).length / hotIdx.length).toBeGreaterThan(0.8)
    expect(gi.cls.some(c => c.startsWith('hot'))).toBe(true)
    expect(gi.neighbours.min).toBeGreaterThan(0)
    const mi = moransI(vals, nb)
    expect(mi.I).toBeGreaterThan(0.2)
    expect(mi.p).toBeLessThanOrEqual(0.02)
    expect(moransI(vals, nb).p).toBe(mi.p) // deterministic
  })

  it('counts points in grid cells', () => {
    const xy: Array<[number, number]> = [[0, 0], [10, 10], [10, 11], [1000, 1000]]
    const g = gridCounts(xy, 100)
    expect(g.cells.reduce((s, c) => s + c.count, 0)).toBe(4)
    expect(g.cells.length).toBe(121)
  })
})
