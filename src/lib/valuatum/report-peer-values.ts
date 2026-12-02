import type { IndexRow } from '../publish.ts'

export const REPORT_PEER_RATIO_VARS = {
    fc: 'cr_financing_costs_percent',
    roi: 'cr_roi_percent_corrected',
    ri: 'cr_relative_indebtedness',
} as const

export const REPORT_PEER_SOURCE_VARS = [
    'cr_fiscal_year_start',
    'cr_fiscal_year_end',
    'cr_fiscal_period_length',
    'text_fas_vtp',
    ...Object.values(REPORT_PEER_RATIO_VARS),
]

export type ReportPeerValues = Pick<IndexRow, keyof typeof REPORT_PEER_RATIO_VARS>

const compactDate = (value: string | number | undefined) => {
    const text = String(value ?? '')
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text.replaceAll('-', '') : text
}

/** Match the source period explicitly, even when the directory assumed a year end. */
export function reportPeerValues(
    model: Record<string, number | string>,
    period: NonNullable<IndexRow['per']>,
): ReportPeerValues {
    const statementType = model.text_fas_vtp
    const sourceMonths = model.cr_fiscal_period_length
    const sourceStart = model.cr_fiscal_year_start
    if (period.months !== 12 || (statementType != null && statementType !== 'v')
        || (sourceMonths != null && sourceMonths !== 12)
        || compactDate(model.cr_fiscal_year_end) !== compactDate(period.end)
        || (sourceStart != null ? compactDate(sourceStart) !== compactDate(period.start) : sourceMonths !== 12)) return {}

    const result: ReportPeerValues = {}
    for (const [field, variable] of Object.entries(REPORT_PEER_RATIO_VARS)) {
        const value = model[variable]
        if (typeof value === 'number' && Number.isFinite(value)) result[field as keyof ReportPeerValues] = value
    }
    return result
}
