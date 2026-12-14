import assert from 'node:assert/strict'
import { test } from 'node:test'
import { INDEXING_PILOT_ORGNRS, MARGIN_PILOT_ORGNRS } from '../src/config/company-pilot.ts'
import { companyMarginPilotCopy } from '../src/lib/company-margin-pilot.ts'
import type { IndexRow } from '../src/lib/publish.ts'

const asOf = '2026-12-14'
const period = { start: '2025-01-01', end: '2025-12-31', months: 12 }
const sni = { version: 'SNI2025', code: '43120', label: 'Mark- och grundarbeten' } as const
const row = (o: string, patch: Partial<IndexRow> = {}): IndexRow => ({
    o, n: 'Testföretag', p: `/foretag/${o}/testforetag/`, rf: [], syn: false,
    q: true, ix: true, fr: 'current', st: 'active', im: asOf,
    s: sni, per: period, om: 0.25, ...patch,
})
const controls = ['5590414404', '5568303399', '5595231613']
const target = row([...MARGIN_PILOT_ORGNRS][0])
const peers = Array.from({ length: 10 }, (_, n) => row(`test-${n}`, { om: n / 100 }))

test('exactly three treatment profiles render, independent of the earlier pilot, and controls never render', () => {
    assert.equal(MARGIN_PILOT_ORGNRS.size, 3)
    for (const id of MARGIN_PILOT_ORGNRS) {
        assert.ok(!INDEXING_PILOT_ORGNRS.has(id))
        assert.match(companyMarginPilotCopy(row(id), peers, asOf) ?? '', /25,0 %/)
    }
    for (const id of [...controls, ...INDEXING_PILOT_ORGNRS]) {
        assert.equal(companyMarginPilotCopy(row(id), peers, asOf), undefined)
    }
})

test('the caption uses same-period median, exact count, excludes self, and keeps zero as a value', () => {
    const irrelevant = [
        target,
        row('wrong-code', { s: { ...sni, code: '42120' } }),
        row('wrong-version', { s: { ...sni, version: 'SNI2007' } }),
        row('wrong-start', { per: { ...period, start: '2025-01-02' } }),
        row('wrong-end', { per: { ...period, end: '2025-12-30' } }),
        row('short', { per: { ...period, months: 6 } }),
        row('synthetic', { syn: true }), row('not-current', { fr: 'aging' }),
        row('not-indexable', { ix: false }), row('missing', { om: undefined }),
        row('not-finite', { om: Number.NaN }),
    ]
    const result = companyMarginPilotCopy(target, [...peers, ...irrelevant], asOf)
    assert.match(result ?? '', /25,0 % under räkenskapsåret 2025/)
    assert.match(result ?? '', /Medianen var 4,5 % bland 10 andra företag/)
    assert.match(result ?? '', /Valuatums bokslutsdatabas.*SNI 43120/)
    assert.equal(companyMarginPilotCopy(target, [...peers.slice(0, 9), ...irrelevant], asOf), undefined)
    assert.match(companyMarginPilotCopy({ ...target, om: 0 }, peers, asOf) ?? '', /var 0,0 %/)
})

test('unavailable or ineligible company values leave the summary unchanged', () => {
    for (const patch of [{ om: undefined }, { om: Number.NaN }, { syn: true }, { fr: 'aging' }, { st: 'bankruptcy' }] as Partial<IndexRow>[]) {
        assert.equal(companyMarginPilotCopy({ ...target, ...patch }, peers, asOf), undefined)
    }
})
