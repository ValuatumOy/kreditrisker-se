import sources from '../data/annual-sources.json' with { type: 'json' }
import { KOMMUNER } from '../config/kommuner.ts'
import type { CompanyRecord } from './contract/types.ts'

interface Filing { start: string; end: string; document: string; municipality?: string; formerOffice?: string }
const registry: Record<string, Filing> = sources

export function attachPublicSources(record: CompanyRecord) {
    const ref = registry[record.orgnr]
    if (!ref || record.synthetic) return
    const period = record.periods.find(p => !p.inferredDates && p.start === ref.start && p.end === ref.end)
    if (period) record.annualDocument = { end: period.end, id: ref.document }
    const code = ref.municipality
    const olderSeat = ref.formerOffice && record.municipality?.code === ref.formerOffice && period === record.periods[0]
    if (code && KOMMUNER[code] && period && period === record.periods[0] && (!record.municipality || olderSeat)) {
        record.municipality = { code, ...KOMMUNER[code] }
        record.officeAsOf = '2026-12-14'
    }
}
