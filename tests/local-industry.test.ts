import assert from 'node:assert/strict'
import test from 'node:test'
import { eligiblePilotRows, localIndustryGroups } from '../src/lib/localIndustry.ts'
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

test('pilot rows add singleton groups and stay ahead of the normal shortlist', () => {
    const rows = [
        row('Pilot singleton', '30100', { s: { version: 'SNI2025', code: '30100', label: 'Vald bransch' } }),
        row('Fel branschtext', '30100'), row('Newest normal', '20100'), row('Normal two', '20100'),
        row('Invalid pilot', '40100', { fr: 'stale' }), row('Synthetic pilot', '50100', { syn: true }),
    ]
    const groups = localIndustryGroups(rows, new Set(['Pilot singleton', 'Invalid pilot', 'Synthetic pilot']))
    assert.deepEqual(groups.map((group) => [group.code, group.companies.map((c) => c.n)]), [
        ['30100', ['Pilot singleton']], ['20100', ['Newest normal', 'Normal two']],
    ])
    assert.equal(groups[0].label, 'Vald bransch')
})

test('pilot rows are limited to published, indexable, current 12-month profiles', () => {
    const rows = [row('Good', '10100'), row('No index', '10100', { ix: false }), row('No data', '10100', { q: false }),
        row('Not active', '10100', { st: 'liquidation' }),
        row('Short', '10100', { per: { start: '2025-01-01', end: '2025-06-30', months: 6 } }),
        row('No path', '10100', { p: '' })]
    assert.deepEqual(eligiblePilotRows(rows, new Set(rows.map((r) => r.o))).map((r) => r.o), ['Good'])
})
