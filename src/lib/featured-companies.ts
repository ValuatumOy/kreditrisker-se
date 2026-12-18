import { FEATURED_COMPANIES } from '../config/featured-companies.ts'
import { fullYear } from './fiscal-period.ts'
import type { IndexRow } from './publish.ts'

/** Preserve the verified shortlist only while the matching accounts remain published. */
export function featuredCompanies(rows: IndexRow[], building?: ReadonlyMap<string, unknown>): IndexRow[] {
    return rows.filter((row) => {
        const verified = FEATURED_COMPANIES[row.o]
        return verified && row.st === 'active' && row.ix && row.q && (row.sm || building?.has(row.o)) && !row.syn
            && row.fr === 'current' && row.p && fullYear(row.per)
            && row.per?.start === '2025-01-01' && row.per.end === '2025-12-31'
            && row.s?.version === 'SNI2025' && row.s.code === verified.sni
            && row.emp === verified.employees && row.ns !== undefined && row.ns >= 10_000
            && row.om !== undefined && Number.isFinite(row.om) && Math.abs(row.om - verified.margin) < 0.00005
    }).sort((a, b) => a.n.localeCompare(b.n, 'sv'))
}
