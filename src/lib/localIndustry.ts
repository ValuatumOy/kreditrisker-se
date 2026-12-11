import { freshFinancialCompanies, type IndexRow } from './publish.ts'

export interface LocalIndustryGroup {
    code: string
    version: string
    label: string
    companies: IndexRow[]
}

/** Small municipality shortlist based on recent, comparable, published accounts. */
export function localIndustryGroups(rows: IndexRow[]): LocalIndustryGroup[] {
    const groups = new Map<string, LocalIndustryGroup>()
    for (const row of rows) {
        if (!row.ix || !row.q || row.syn || !row.p || row.fr !== 'current' || row.per?.months !== 12 || !row.s) continue
        const key = `${row.s.version}:${row.s.code}`
        const group = groups.get(key) ?? { code: row.s.code, version: row.s.version.replace('SNI', ''), label: row.s.label, companies: [] }
        group.companies.push(row)
        groups.set(key, group)
    }
    return [...groups.values()]
        .filter((group) => group.companies.length >= 2)
        .sort((a, b) => b.companies.length - a.companies.length || a.label.localeCompare(b.label, 'sv') || a.code.localeCompare(b.code) || a.version.localeCompare(b.version))
        .slice(0, 4)
        .map((group) => ({ ...group, companies: freshFinancialCompanies(group.companies, 2) }))
}
