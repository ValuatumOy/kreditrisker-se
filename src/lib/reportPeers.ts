import { MIN_PEERS, sortedMedian } from './peers.ts'
import type { IndexRow } from './publish.ts'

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

// The report reader accepts exactly twelve complete months ending on a month boundary.
function completeYear(period: Period, asOf: string): boolean {
    if (period.end > asOf) return false
    const end = new Date(`${period.end}T00:00:00Z`)
    if (!Number.isFinite(end.getTime())) return false
    const year = end.getUTCFullYear()
    const month = end.getUTCMonth() + 1
    return period.end === new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
        && period.start === new Date(Date.UTC(year - 1, month, 1)).toISOString().slice(0, 10)
}

export function eligibleReportPeer(row: IndexRow, asOf: string) {
    const period = row.per
    const sni = row.s
    if (row.syn || !row.ix || !row.q || row.fr !== 'current' || period?.months !== 12
        || sni?.version !== 'SNI2025' || !/^\d{5}$/.test(sni.code) || sni.code === '00000'
        || !sni.label.trim() || !completeYear(period, asOf)) return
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
