import type { FiscalPeriod } from './contract/types.ts'

export type Period = Pick<FiscalPeriod, 'start' | 'end' | 'months' | 'inferredDates'>

export function inclusiveDays(start: string, end: string): number {
    return (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1
}

/** Match complete calendar months, including February in leap years. */
export function wholeMonths(period: Period): boolean {
    if (period.inferredDates || !period.start.endsWith('-01')) return false
    const start = new Date(period.start)
    if (!Number.isFinite(start.getTime())) return false
    const last = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + period.months, 0)
    return period.end === new Date(last).toISOString().slice(0, 10)
}

export function fullYear(period?: Period): boolean {
    return period?.months === 12 && wholeMonths(period)
}
