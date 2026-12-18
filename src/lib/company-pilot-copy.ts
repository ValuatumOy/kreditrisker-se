import type { PublishedCompany } from './contract/types.ts'
import type { IndexRow } from './publish.ts'
import { compactSek, date, periodLabel } from './format.ts'
import { financialChange, summarize } from './summary.ts'
import { numeric } from './metrics.ts'
import { fullYear } from './fiscal-period.ts'
import { MIN_PEERS, sortedMedian } from './peers.ts'

/** A factual lead and, when there is a sufficiently large exact cohort, a sales comparison. */
export function companyPilotCopy(company: PublishedCompany, rows: IndexRow[]): { lead: string; comparison?: string } | null {
    const r = company.record
    const period = r.periods[0]
    if (!period || r.synthetic || r.status.code !== 'active' || !company.quality.indexable
        || period.currency !== 'SEK' || !fullYear(period) || company.freshness !== 'current') return null

    const changes = financialChange(company)
    const summaryPeriod = summarize(company).find((text) => text.startsWith(`Räkenskapsåret ${periodLabel(period)}`))
    const sales = numeric(period.income.netSales)
    const profit = numeric(period.income.operatingProfit)
    const figure = sales !== undefined
        ? `nettoomsättningen var ${compactSek(period.income.netSales).text}`
        : profit !== undefined ? `rörelseresultatet var ${compactSek(period.income.operatingProfit).text}` : undefined
    const latestSummary = summaryPeriod ?? (figure ? `Räkenskapsåret ${periodLabel(period)} var ${figure}.` : undefined)
    if (!latestSummary) return null

    const past = changes.length || !(sales && Number.isFinite(sales) && sales > 0) ? undefined
        : r.periods.slice(1).find((candidate) => {
            const pastSales = numeric(candidate.income.netSales)
            return fullYear(candidate) && candidate.end < period.start && candidate.currency === period.currency
                && candidate.consolidated === period.consolidated && candidate.framework === period.framework
                && pastSales !== undefined && Number.isFinite(pastSales) && pastSales > 0
        })
    const lead = changes[0] ?? (past
        ? `${latestSummary} Under de tolv månaderna fram till ${date(past.end)} var nettoomsättningen ${compactSek(past.income.netSales).text}.`
        : latestSummary)

    const mainSni = r.sni[0]
    if (!mainSni || sales === undefined || !Number.isFinite(sales) || sales <= 0) return { lead }
    const cohort = rows.filter((peer) => peer.o !== r.orgnr && !peer.syn && peer.ix && peer.q && peer.fr === 'current'
        && peer.s?.code === mainSni.code && peer.s.version === mainSni.version
        && peer.per?.start === period.start && peer.per.end === period.end
        && fullYear(peer.per) && Number.isFinite(peer.ns) && peer.ns! > 0).map((peer) => peer.ns!)
    if (cohort.length < MIN_PEERS) return { lead }

    cohort.sort((a, b) => a - b)
    const median = sortedMedian(cohort)
    const medianText = compactSek({ status: 'derived', value: median, formula: 'median', inputs: [] }).text
    const comparison = `Medianen för nettoomsättning var ${medianText} bland ${cohort.length} andra svenska företag med samma huvudbransch (SNI ${mainSni.code}) och bokslutsperiod ${periodLabel(period)}. Jämförelsen bygger på bokslut i Valuatums databas.`
    return { lead, comparison }
}
