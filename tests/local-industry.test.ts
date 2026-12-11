import assert from 'node:assert/strict'
import test from 'node:test'
import { localIndustryGroups } from '../src/lib/localIndustry.ts'
import type { IndexRow } from '../src/lib/publish.ts'

function row(name: string, code: string, overrides: Partial<IndexRow> = {}): IndexRow {
    return {
        o: name, n: name, p: `/foretag/${name}/`, rf: [], st: 'active', fr: 'current', ix: true, q: true, syn: false,
        s: { version: 'SNI2025', code, label: code === '10100' ? 'Livsmedel' : 'Bygg' },
        per: { start: '2025-01-01', end: '2025-12-31', months: 12, filedAt: '2026-03-01' }, ns: 10_000_000, im: '2026-12-01',
        ...overrides,
    }
}

test('local industry shortlist uses recent actual comparable accounts and is deterministic', () => {
    const rows = [
        row('Bygg B', '20100'), row('Livsmedel A', '10100'), row('Bygg A', '20100', { per: { start: '2025-01-01', end: '2025-12-31', months: 12, filedAt: '2026-04-01' } }),
        row('Synthetic', '10100', { syn: true }), row('Stale', '10100', { fr: 'stale' }), row('Short year', '10100', { per: { start: '2025-01-01', end: '2025-06-30', months: 6 } }),
        row('Below threshold', '10100', { q: false }), row('Noindex', '10100', { ix: false }),
    ]
    assert.deepEqual(localIndustryGroups(rows).map((group) => [group.code, group.companies.map((c) => c.n)]), [['20100', ['Bygg A', 'Bygg B']]])
})
