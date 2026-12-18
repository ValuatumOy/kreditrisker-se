import assert from 'node:assert/strict'
import test from 'node:test'
import { featuredCompanies } from '../src/lib/featured-companies.ts'
import { FEATURED_COMPANIES } from '../src/config/featured-companies.ts'
import type { IndexRow } from '../src/lib/publish.ts'

function row(overrides: Partial<IndexRow> = {}): IndexRow {
    return {
        o: '5568125099', n: 'OFFO BYGG AB', p: '/foretag/5568125099/offo-bygg-ab/', rf: [],
        st: 'active', fr: 'current', ix: true, q: true, sm: true, syn: false, im: '2026-12-18',
        s: { version: 'SNI2025', code: '43320', label: 'Byggnadssnickeriarbeten' },
        per: { start: '2025-01-01', end: '2025-12-31', months: 12 },
        emp: 3, ns: 3419072, om: 0.01673612,
        ...overrides,
    }
}

test('the selected companies need matching, published annual data to gain a direct hub link', () => {
    assert.equal(Object.keys(FEATURED_COMPANIES).length, 50)
    assert.deepEqual(featuredCompanies([row()]).map(r => r.o), ['5568125099'])
    assert.equal(featuredCompanies([row({ sm: undefined })], new Map([['5568125099', true]])).length, 1)
    for (const invalid of [
        { st: 'bankruptcy' }, { fr: 'stale' }, { sm: undefined }, { q: false }, { ix: false }, { syn: true },
        { emp: 1 }, { ns: 9999 }, { om: NaN }, { om: 0.3 },
        { per: { start: '2024-07-01', end: '2025-12-31', months: 18 } },
        { per: { start: '2025-01-01', end: '2025-12-31', months: 12, inferredDates: true } },
        { s: { version: 'SNI2007', code: '43320', label: 'Bygg' } },
    ] as Partial<IndexRow>[]) assert.deepEqual(featuredCompanies([row(invalid)]), [])
})
