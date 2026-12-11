import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companyPilotCopy } from '../src/lib/company-pilot-copy.ts'
import { publishCompany, toRow, type IndexRow } from '../src/lib/publish.ts'
import { AS_OF, batch1, byName } from './helpers.ts'

test('pilot comparison needs ten real current companies with the exact main SNI and fiscal period', () => {
    const record = byName(batch1(), 'Exempel Mjukvara')
    record.synthetic = false
    const company = publishCompany(record, undefined, AS_OF)
    const base = toRow(company)
    const peers: IndexRow[] = Array.from({ length: 10 }, (_, i) => ({
        ...base, o: `peer-${i}`, n: `Peer ${i}`, syn: false, ix: true, q: true, fr: 'current', ns: (i + 1) * 1_000_000,
    }))

    const result = companyPilotCopy(company, peers)
    assert.ok(result?.comparison)
    assert.match(result.comparison, /10 andra svenska företag/)
    assert.match(result.comparison, /Medianen/)
    assert.match(result.comparison, /Valuatums databas/)

    assert.equal(companyPilotCopy(company, peers.slice(0, 9))?.comparison, undefined)
    const mismatched = peers.map((peer, i) => i === 0 ? { ...peer, per: { ...peer.per!, end: '2024-12-31' } } : peer)
    assert.equal(companyPilotCopy(company, mismatched)?.comparison, undefined)
    const wrongIndustry = peers.map((peer, i) => i === 0 ? { ...peer, s: { ...peer.s!, code: '00000' } } : peer)
    assert.equal(companyPilotCopy(company, wrongIndustry)?.comparison, undefined)
    const wrongVersion = peers.map((peer, i) => i === 0 ? { ...peer, s: { ...peer.s!, version: peer.s!.version === 'SNI2007' ? 'SNI2025' as const : 'SNI2007' as const } } : peer)
    assert.equal(companyPilotCopy(company, wrongVersion)?.comparison, undefined)
    const ineligible = peers.map((peer, i) => i === 0 ? { ...peer, ix: false } : peer)
    assert.equal(companyPilotCopy(company, ineligible)?.comparison, undefined)
    const noSales = peers.map((peer, i) => i === 0 ? { ...peer, ns: 0 } : peer)
    assert.equal(companyPilotCopy(company, noSales)?.comparison, undefined)
})

test('pilot names the closest non-overlapping twelve-month period when the previous accounts overlap', () => {
    const record = byName(batch1(), 'Exempel Mjukvara')
    record.synthetic = false
    const latest = record.periods[0]
    latest.start = '2025-01-01'
    latest.end = '2025-12-31'
    latest.months = 12
    const overlap = { ...latest, start: '2024-04-01', end: '2025-03-31' }
    const earlier = { ...latest, start: '2023-10-01', end: '2024-09-30' }
    record.periods = [latest, overlap, earlier]

    const result = companyPilotCopy(publishCompany(record, undefined, '2026-12-11'), [])
    assert.match(result?.lead ?? '', /Räkenskapsåret 2025/)
    assert.match(result?.lead ?? '', /tolv månaderna fram till 30 sep 2024/)
    assert.doesNotMatch(result?.lead ?? '', /31 mar 2025|året innan/)
})
