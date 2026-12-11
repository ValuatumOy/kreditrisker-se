import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessQuality } from '../src/lib/quality.ts'
import { freshnessOf } from '../src/lib/freshness.ts'
import { financialChange, summarize } from '../src/lib/summary.ts'
import { buildSite, publishCompany, relatedCompanies, toRow, type Site, type IndexRow } from '../src/lib/publish.ts'
import { AS_OF, batch1, byName } from './helpers.ts'
import type { CompanyRecord } from '../src/lib/contract/types.ts'

const asReal = (r: CompanyRecord): CompanyRecord => ({ ...r, synthetic: false })
const opts = { publishSoleTraders: false }

test('freshness: current, aging, stale, none', () => {
    const rows = batch1()
    assert.equal(freshnessOf(byName(rows, 'Exempel Mjukvara'), AS_OF), 'current')
    assert.equal(freshnessOf(byName(rows, 'Exempel Metall'), AS_OF), 'stale')
    assert.equal(freshnessOf(byName(rows, 'Exempel Nystart'), AS_OF), 'none')
    const aging = byName(rows, 'Exempel Mjukvara')
    aging.periods = aging.periods.slice(1) // newest now ends 2024-12-31, ~21 months before as-of
    assert.equal(freshnessOf(aging, AS_OF), 'aging')
})

test('full data passes the threshold but synthetic is never indexable', () => {
    const r = byName(batch1(), 'Exempel Mjukvara')
    const q = assessQuality(r, freshnessOf(r, AS_OF), opts)
    assert.equal(q.meetsThreshold, true)
    assert.equal(q.indexable, false)
    assert.deepEqual(q.reasons, ['syntetiska testdata'])
    assert.equal(assessQuality(asReal(r), 'current', opts).indexable, true)
})

test('sparse, stale and empty profiles are kept out of the index', () => {
    const rows = batch1().map(asReal)
    for (const [name, reason] of [
        ['Exempel Fastigheter', 'för få nyckelposter'],
        ['Exempel Metall', 'äldre än 31 månader'],
        ['Exempel Nystart', 'inget bokslut'],
    ] as const) {
        const r = byName(rows, name)
        const q = assessQuality(r, freshnessOf(r, AS_OF), opts)
        assert.equal(q.indexable, false, name)
        assert.ok(q.reasons.some((x) => x.includes(reason)), `${name}: ${q.reasons}`)
    }
})

test('sole traders are not published unless explicitly enabled', () => {
    const r = asReal(byName(batch1(), 'Exempel Frisör'))
    assert.equal(assessQuality(r, 'none', opts).publishable, false)
    assert.equal(assessQuality(r, 'none', { publishSoleTraders: true }).publishable, true)
})

test('missing municipality preserves indexing and rankings but creates no municipality hub', () => {
    const r = asReal(byName(batch1(), 'Exempel Mjukvara'))
    delete r.municipality
    const c = publishCompany(r, undefined, AS_OF)
    assert.equal(c.quality.indexable, true)
    assert.deepEqual(c.quality.reasons, [])
    const site = buildSite([c], [toRow(c)], 'test')
    assert.equal(site.municipalities.length, 0)
    assert.equal(site.industries.length, 1)
    assert.ok(site.rankings.find((x) => x.slug === 'storst-omsattning')!.entries.some((x) => x.company.o === r.orgnr))
    assert.doesNotMatch(summarize(c).join(' '), /kommun/)
})

test('related links keep industry first, deduplicate, then fill from the municipality', () => {
    const company = publishCompany(byName(batch1(), 'Exempel Mjukvara'), undefined, AS_OF)
    const row = (o: string) => ({ o, q: true, ix: true, fr: 'current', syn: false, p: `/foretag/${o}/` } as IndexRow)
    const self = row(company.record.orgnr)
    const a = row('a'), b = row('b'), c = row('c')
    const site = {
        industries: [{ code: company.record.sni[0].code, companies: [self, a, b] }],
        municipalities: [{ code: company.record.municipality!.code, companies: [self, b, c] }],
    } as Site
    assert.deepEqual(relatedCompanies(site, company, 3).map((r) => r.o), ['a', 'b', 'c'])
    assert.deepEqual(relatedCompanies(site, company, 1).map((r) => r.o), ['a'])
    assert.deepEqual(relatedCompanies(site, company, 0), [])
})

test('summary states facts only and flags stale data', () => {
    const stale = publishCompany(byName(batch1(), 'Exempel Metall'), undefined, AS_OF)
    const text = summarize(stale).join(' ')
    assert.match(text, /Linköpings kommun/)
    assert.match(text, /Räkenskapsåret 2022/)
    assert.match(text, /det senaste bokslutet vi har för företaget/)
    assert.doesNotMatch(text, /nyare siffror finns inte/)
    assert.doesNotMatch(text, /frisk|stark|riskabel|svag|sund/i)
    const sparse = summarize(publishCompany(byName(batch1(), 'Exempel Fastigheter'), undefined, AS_OF)).join(' ')
    assert.match(sparse, /Umeå kommun/)
    assert.doesNotMatch(sparse, /Soliditeten/)
    assert.doesNotMatch(sparse, /rörelseresultatet/)
})

test('summary connects comparable sales, margin and reported cost shares', () => {
    const r = byName(batch1(), 'Exempel Mjukvara')
    const [current, previous] = r.periods
    current.income.netSales = { status: 'reported', value: 311_667_000, source: current.source }
    previous.income.netSales = { status: 'reported', value: 215_271_000, source: previous.source }
    current.ratios.operatingMargin = { status: 'reported', value: 0.106, source: current.source }
    previous.ratios.operatingMargin = { status: 'reported', value: 0.111, source: previous.source }
    current.income.rawMaterialsAndGoods = { status: 'reported', value: -230_716_000, source: current.source }
    previous.income.rawMaterialsAndGoods = { status: 'reported', value: -156_391_000, source: previous.source }
    const company = publishCompany(r, undefined, AS_OF)
    const [lead, costs] = financialChange(company)
    assert.match(lead, /ökade nettoomsättningen med 44,8 % till 311,7 Mkr och rörelsemarginalen sjönk från 11,1 % till 10,6 %/)
    assert.match(costs, /74,0 % av nettoomsättningen, mot 72,6 % året före/)
    assert.equal(summarize(company)[1], lead)

    previous.income.rawMaterialsAndGoods = { status: 'missing', reason: 'not_in_source' }
    assert.deepEqual(financialChange(company), [lead])
    previous.income.rawMaterialsAndGoods = { status: 'reported', value: 0, source: previous.source }
    assert.deepEqual(financialChange(company), [lead])
})

test('summary uses operating profit in kronor when the margin exceeds turnover', () => {
    const r = byName(batch1(), 'Exempel Mjukvara')
    const [current, previous] = r.periods
    current.income.netSales = { status: 'reported', value: 95, source: current.source }
    current.ratios.operatingMargin = { status: 'reported', value: -248, source: current.source }
    current.income.operatingProfit = { status: 'reported', value: -23_700, source: current.source }
    previous.income.operatingProfit = { status: 'reported', value: 20_000, source: previous.source }
    const comparison = financialChange(publishCompany(r, undefined, AS_OF)).join(' ')
    assert.match(comparison, /rörelseresultatet sjönk från 20 tkr till −24 tkr/)
    assert.doesNotMatch(comparison, /rörelsemarginalen/)
})

test('summary falls back to the latest figures when periods cannot be compared', () => {
    for (const mismatch of [{ months: 18 }, { consolidated: true }, { framework: 'IFRS' }, { currency: 'EUR' }, { end: '2023-12-31' }] as const) {
        const r = byName(batch1(), 'Exempel Mjukvara')
        Object.assign(r.periods[1], mismatch)
        const company = publishCompany(r, undefined, AS_OF)
        assert.deepEqual(financialChange(company), [], JSON.stringify(mismatch))
        const text = summarize(company).join(' ')
        assert.match(text, /Räkenskapsåret 2025 var nettoomsättningen/)
        assert.doesNotMatch(text, /från året innan|jämfört med/)
    }
})

test('missing SNI alone does not hide a useful profile; core data, status and freshness still gate indexing', () => {
    const r = asReal(byName(batch1(), 'Exempel Mjukvara'))
    r.sni = []
    const c = publishCompany(r, undefined, AS_OF)
    assert.equal(c.quality.indexable, true)
    assert.deepEqual(c.quality.reasons, [])
    const site = buildSite([c], [toRow(c)], 'test')
    assert.equal(site.industries.length, 0)
    assert.equal(site.municipalities.length, 1)
    assert.doesNotMatch(summarize(c).join(' '), /SNI|verksamhet inom/)
    assert.equal(assessQuality(r, 'stale', opts).indexable, false)
    r.status.code = 'unknown'
    assert.equal(assessQuality(r, 'current', opts).indexable, false)
    const sparse = asReal(byName(batch1(), 'Exempel Fastigheter'))
    sparse.sni = []
    assert.equal(assessQuality(sparse, 'current', opts).indexable, false)
})
