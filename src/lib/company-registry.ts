import fs from 'node:fs'
import type { CompanyRecord, CompanyStatusCode, SourceRef } from './contract/types.ts'

export type RegistryEntry = { code: CompanyStatusCode | 'registered' | 'other'; since?: string }
export type CompanyRegistry = { schemaVersion: 1; registryDate: string; retrievedAt: string; sha256: string; entries: Record<string, RegistryEntry> }
const codes = new Set(['registered', 'other', 'bankruptcy', 'liquidation', 'reconstruction', 'deregistered'])
const iso = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s

export function readCompanyRegistry(file: string, asOf: string): CompanyRegistry {
    const r = JSON.parse(fs.readFileSync(file, 'utf8')) as CompanyRegistry
    if (r.schemaVersion !== 1 || !iso(r.registryDate) || !iso(r.retrievedAt) || !iso(asOf)
        || r.registryDate > asOf || r.retrievedAt < r.registryDate || r.retrievedAt > asOf
        || Date.parse(asOf) - Date.parse(r.registryDate) > 14 * 86400000
        || !/^[a-f0-9]{64}$/.test(r.sha256) || !r.entries || Array.isArray(r.entries) || !Object.keys(r.entries).length)
        throw new Error('Invalid or stale company registry snapshot')
    for (const [org, e] of Object.entries(r.entries)) {
        if (!/^\d{10}$/.test(org) || !e || !codes.has(e.code) || (e.since !== undefined && (!iso(e.since) || e.since > r.registryDate))
            || (['bankruptcy', 'liquidation', 'reconstruction', 'deregistered'].includes(e.code) && !e.since))
            throw new Error(`Invalid registry company ${org}`)
    }
    return r
}

export function verifiedRegistryStatus(registry: CompanyRegistry, org: string, current: CompanyRecord['status']): CompanyRecord['status'] {
    const entry = registry.entries[org]
    if (!entry) throw new Error(`Company ${org} is not in verified registry snapshot`)
    if ((current.since && current.since > registry.registryDate)
        || (current.source.source === 'bolagsverket-foretagsinformation' && (current.source.registeredAt ?? current.source.retrievedAt) > registry.registryDate)) return current
    // Missing proceedings do not establish that a previous bankruptcy was cancelled.
    const code = entry.code === 'registered' || entry.code === 'other'
        ? (current.code === 'active' ? 'active' : 'unknown') : entry.code
    const source: SourceRef = { source: 'bolagsverket-foretagsinformation', retrievedAt: registry.retrievedAt,
        registeredAt: registry.registryDate, documentId: `bolagsverket_bulkfil:${registry.registryDate}:sha256:${registry.sha256}` }
    return { code, ...(entry.since ? { since: entry.since } : {}), source }
}
