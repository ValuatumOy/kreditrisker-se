import { createHash } from 'node:crypto'
import type { PublishedCompany } from './contract/types.ts'
import { financialChange, summarize } from './summary.ts'
import { scbComparison } from './scb.ts'

function visibleContent(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visibleContent)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value)
        .filter(([key]) => !['provenance', 'retrievedAt'].includes(key) &&
            !(['documentId', 'registeredAt'].includes(key) && String((value as Record<string, unknown>).documentId).startsWith('bolagsverket_bulkfil:')))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, visibleContent(child)]))
}

/** Hashes source content while ignoring import and retrieval bookkeeping. */
export function companyContentRevision(company: PublishedCompany, pilotSummary?: string): string {
    return createHash('sha256').update(JSON.stringify({
        record: visibleContent(company.record),
        summary: summarize(company),
        financialChange: financialChange(company),
        scb: scbComparison(company)?.band,
        pilotSummary,
        freshness: company.freshness,
        quality: company.quality,
    })).digest('hex')
}

export function hasNewFinancialComparison(company: PublishedCompany): boolean {
    return financialChange(company).length > 0 || scbComparison(company) !== null
}
