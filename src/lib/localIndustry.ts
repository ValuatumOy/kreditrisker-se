import { freshFinancialCompanies, type IndexRow } from './publish.ts'
import { fullYear } from './fiscal-period.ts'

export interface LocalIndustryGroup {
    code: string
    version: string
    label: string
    companies: IndexRow[]
}

/** Real, published pilot rows with comparable current accounts. */
export function eligiblePilotRows(rows: IndexRow[], orgnrs: ReadonlySet<string>): IndexRow[] {
    return rows.filter((row) => orgnrs.has(row.o) && row.st === 'active' && row.ix && row.q && !row.syn && Boolean(row.p)
        && row.fr === 'current' && fullYear(row.per) && Boolean(row.s))
}

/** Small municipality shortlist based on recent, comparable, published accounts. */
export function localIndustryGroups(rows: IndexRow[], pilotOrgnrs: ReadonlySet<string> = new Set()): LocalIndustryGroup[] {
    const groups = new Map<string, LocalIndustryGroup>()
    for (const row of rows) {
        if (!row.ix || !row.q || row.syn || !row.p || row.fr !== 'current' || !fullYear(row.per) || !row.s) continue
        const key = `${row.s.version}:${row.s.code}`
        const group = groups.get(key) ?? { code: row.s.code, version: row.s.version.replace('SNI', ''), label: row.s.label, companies: [] }
        group.companies.push(row)
        groups.set(key, group)
    }
    const sorted = [...groups.values()]
        .filter((group) => group.companies.length >= 2)
        .sort((a, b) => b.companies.length - a.companies.length || a.label.localeCompare(b.label, 'sv') || a.code.localeCompare(b.code) || a.version.localeCompare(b.version))
    const selected = eligiblePilotRows(rows, pilotOrgnrs)
    const chosen = new Set(selected.map((row) => groups.get(`${row.s!.version}:${row.s!.code}`)!))
    for (const group of sorted.slice(0, 4)) chosen.add(group)
    let remaining = Math.max(0, 10 - selected.length)
    return [...chosen].map((group) => {
        const pilots = selected.filter((row) => row.s!.version === `SNI${group.version}` && row.s!.code === group.code)
        const label = pilots[0]?.s?.label ?? group.label
        const regular = freshFinancialCompanies(group.companies.filter((row) => !pilotOrgnrs.has(row.o) && (!pilots.length || row.s?.label === label)), 2)
        const companies = [...pilots, ...regular.slice(0, remaining)]
        remaining -= companies.length - pilots.length
        return { ...group, label, companies }
    }).filter((group) => group.companies.length > 0)
}
