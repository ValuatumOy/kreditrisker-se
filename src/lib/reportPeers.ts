import { MIN_PEERS, sortedMedian } from './peers.ts'
import type { IndexRow } from './publish.ts'
import { fullYear } from './fiscal-period.ts'

const fields = {
    cr_equity_ratio: 'er',
    ebit_percent: 'om',
    ns_growth: 'rg',
    cr_financing_costs_percent: 'fc',
    cr_roi_percent_corrected: 'roi',
    cr_relative_indebtedness: 'ri',
} as const
type Metric = keyof typeof fields
type Observation = { median: number; n: number }
type Period = { start: string; end: string }
type Cohort = Period & { values: Partial<Record<Metric, number[]>> }
export type ReportPeerData = {
    schemaVersion: 1
    country: 'SE'
    sni: string
    industryName: string
    asOf: string
    periods: (Period & { metrics: Partial<Record<Metric, Observation>> })[]
}

const metrics = Object.keys(fields) as Metric[]

export function eligibleReportPeer(row: IndexRow, asOf: string) {
    const period = row.per
    const sni = row.s
    if (row.syn || !row.ix || !row.q || row.fr !== 'current' || !period || period.end > asOf
        || sni?.version !== 'SNI2025' || !/^\d{5}$/.test(sni.code) || sni.code === '00000'
        || !sni.label.trim() || !fullYear(period)) return
    return { period, sni }
}

/** Aggregates only, grouped by the exact SNI and both fiscal dates. */
export function reportPeers(rows: Iterable<IndexRow>, asOf: string): ReportPeerData[] {
    const industries = new Map<string, { name: string; periods: Map<string, Cohort> }>()
    for (const row of rows) {
        const peer = eligibleReportPeer(row, asOf)
        if (!peer) continue
        const { sni, period: { start, end } } = peer
        let industry = industries.get(sni.code)
        if (!industry) {
            industry = { name: sni.label.trim(), periods: new Map() }
            industries.set(sni.code, industry)
        }
        let cohort = industry.periods.get(end)
        if (!cohort) {
            cohort = { start, end, values: {} }
            industry.periods.set(end, cohort)
        }
        for (const metric of metrics) {
            const value = row[fields[metric]]
            if (value !== undefined && Number.isFinite(value)) (cohort.values[metric] ??= []).push(value)
        }
    }

    return [...industries.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([sni, industry]) => {
        const periods = [...industry.periods.values()].sort((a, b) => a.end.localeCompare(b.end)).flatMap(cohort => {
            const observations: Partial<Record<Metric, Observation>> = {}
            for (const metric of metrics) {
                const values = cohort.values[metric]
                if (values && values.length >= MIN_PEERS)
                    observations[metric] = { median: sortedMedian(values.sort((a, b) => a - b)), n: values.length }
            }
            return Object.keys(observations).length ? [{ start: cohort.start, end: cohort.end, metrics: observations }] : []
        })
        return periods.length ? [{ schemaVersion: 1, country: 'SE', sni, industryName: industry.name, asOf, periods }] : []
    })
}
