import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { scbComparison, scbSector, scbSectors } from '../src/lib/scb.ts'
import { mapBundle } from '../src/lib/valuatum/map.ts'
import { publishCompany } from '../src/lib/publish.ts'
import type { PublishedCompany } from '../src/lib/contract/types.ts'

function company(): PublishedCompany {
    const b = JSON.parse(fs.readFileSync(new URL('./fixtures-api-bundle.json', import.meta.url), 'utf8'))
    const result = mapBundle(b, { batchId: 'scb-test', importedAt: '2026-12-18' })
    assert.ok(result.ok)
    const r = result.record
    r.sni = [{ version: 'SNI2025', code: '43320', label: 'Byggnadssnickeriarbeten' }]
    const p = r.periods[0]
    p.start = '2025-01-01'; p.end = '2025-12-31'; p.months = 12
    delete p.inferredDates
    p.employees = { status: 'reported', value: 3, source: p.source }
    p.income.netSales = { status: 'reported', value: 3419072, source: p.source }
    p.income.operatingProfit = { status: 'reported', value: 57222, source: p.source }
    p.ratios.operatingMargin = { status: 'reported', value: .01673612, source: p.source }
    return publishCompany(r, undefined, '2026-12-18')
}

test('SCB exact SNI 2025 cohorts retain published counts and quartiles', () => {
    assert.equal(scbSectors().length, 653)
    assert.equal(scbSectors().reduce((n,s) => n+s.bands.length,0), 2752)
    assert.equal(scbSector('43.320'), undefined)
    for (const sector of scbSectors()) for (const b of sector.bands) {
        assert.match(sector.code, /^\d{5}$/)
        assert.ok(b.n >= 10 && Number.isInteger(b.n))
        assert.ok([b.q1,b.median,b.q3].every(Number.isFinite))
        assert.ok(b.q1<=b.median && b.median<=b.q3)
    }
    const data = scbComparison(company())!
    assert.ok(data)
    assert.equal(data.band.n, 5377)
    assert.equal(data.band.q1, .002)
    assert.equal(data.band.median, .05)
    assert.ok(Math.abs(data.band.q3-.119)<1e-12)
})

test('financial and source mismatches never receive a size comparison', () => {
    const alter: ((c: PublishedCompany) => void)[] = [
        c => { c.record.synthetic = true },
        c => { c.record.status.code = 'bankruptcy' },
        c => { c.record.status.code = 'unknown' },
        c => { c.record.sni[0].version = 'SNI2007' },
        c => { c.record.sni[0].code = '00000' },
        c => { c.record.periods[0].currency = 'EUR' },
        c => { c.record.periods[0].consolidated = true },
        c => { c.record.periods[0].start = '2024-07-01' },
        c => { c.record.periods[0].inferredDates = true },
        c => { c.record.periods[0].employees = { status: 'missing', reason: 'not_in_source' } },
        c => { c.record.periods[0].employees = { status: 'reported', value: .5, source: c.record.status.source } },
        c => { c.record.periods[0].employees = { status: 'reported', value: -1, source: c.record.status.source } },
        c => { c.record.periods[0].income.netSales = { status: 'reported', value: 9999, source: c.record.status.source } },
        c => { c.record.periods[0].ratios.operatingMargin = { status: 'reported', value: .5, source: c.record.status.source } },
        c => { c.freshness = 'aging' },
        c => { c.quality.indexable = false },
    ]
    for(const fn of alter){const c=company();fn(c);assert.equal(scbComparison(c),null,fn.toString())}
})

test('employee bands cover boundaries and preserve zero and negative profit', () => {
    for (const [staff,key] of [[0,'1'],[1,'2'],[4,'2'],[5,'3'],[9,'3'],[10,'4'],[19,'4'],[20,'5'],[49,'5'],[50,'6']]) {
        const c = company()
        c.record.periods[0].employees = { status: 'reported', value: Number(staff), source: c.record.status.source }
        assert.equal(scbComparison(c)?.band.key,key)
    }
    for(const value of [0,-5_000_000]) {
        const c=company(),p=c.record.periods[0]
        p.income.operatingProfit={status:'reported',value,source:p.source}
        p.ratios.operatingMargin={status:'reported',value:value/3419072,source:p.source}
        assert.equal(scbComparison(c)?.profit,value)
    }
})
