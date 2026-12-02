import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IndexRow } from '../src/lib/publish.ts'
import { reportPeers } from '../src/lib/reportPeers.ts'

const period = { start: '2025-01-01', end: '2025-12-31', months: 12 }
const sni = { version: 'SNI2025', code: '43120', label: 'Mark- och grundarbeten' } as const
const row = (i: number, overrides: Partial<IndexRow> = {}): IndexRow => ({
    o: String(i), n: `Företag ${i}`, p: `/foretag/${i}/`, rf: [], syn: false,
    q: true, ix: true, fr: 'current', st: 'active', im: '2026-11-26',
    s: sni, per: period, er: i / 10, om: i === 9 ? undefined : 0.1, rg: i === 9 ? 0 : 0.05, ...overrides,
})

test('Swedish report cohorts include all six metrics and keep industries and fiscal periods separate', () => {
    const peers = Array.from({ length: 10 }, (_, i) => row(i, {
        fc: i === 9 ? 0 : 0.02, roi: 0.08, ri: 0.14,
    }))
    const secondIndustry = { ...sni, code: '43130', label: 'Markundersökning' } as const
    const second = Array.from({ length: 10 }, (_, i) => row(100 + i, { s: secondIndustry, er: 0.31, ri: 0.22 }))
    const offScope = [
        row(10, { syn: true }), row(11, { ix: false }), row(12, { fr: 'aging' }),
        row(13, { s: { ...sni, version: 'SNI2007' } }),
        row(14, { per: { ...period, months: 6 } }),
        row(15, { per: { ...period, start: '2025-02-01', end: '2026-01-31' } }),
    ]
    const [building, testing] = reportPeers([...peers, ...second, ...offScope], '2026-11-26')
    assert.deepEqual(building, {
        schemaVersion: 1, country: 'SE', sni: '43120', industryName: sni.label, asOf: '2026-11-26',
        periods: [{ start: period.start, end: period.end, metrics: {
            cr_equity_ratio: { median: 0.45, n: 10 },
            ns_growth: { median: 0.05, n: 10 },
            cr_financing_costs_percent: { median: 0.02, n: 10 },
            cr_roi_percent_corrected: { median: 0.08, n: 10 },
            cr_relative_indebtedness: { median: 0.14, n: 10 },
        } }],
    })
    assert.equal(testing.sni, '43130')
    assert.equal(testing.industryName, secondIndustry.label)
    assert.deepEqual(testing.periods[0].metrics, {
        cr_equity_ratio: { median: 0.31, n: 10 },
        ebit_percent: { median: 0.1, n: 10 },
        ns_growth: { median: 0.05, n: 10 },
        cr_relative_indebtedness: { median: 0.22, n: 10 },
    })
})

test('only completed full years can enter the report feed', () => {
    const periods = [
        { start: '2024-07-01', end: '2025-06-30', months: 12 },
        { start: '2025-01-01', end: '2025-12-30', months: 12 },
        { start: '2025-01-15', end: '2025-12-31', months: 12 },
        { start: '2026-01-01', end: '2026-12-31', months: 12 },
    ]
    const rows = periods.flatMap((per, group) => Array.from({ length: 10 }, (_, i) => row(group * 10 + i, { per })))
    assert.deepEqual(reportPeers(rows, '2026-11-26')[0].periods.map(({ start, end }) => [start, end]), [['2024-07-01', '2025-06-30']])
})
