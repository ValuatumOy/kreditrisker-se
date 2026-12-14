import { MARGIN_PILOT_ORGNRS } from '../config/company-pilot.ts'
import { percent, periodLabel } from './format.ts'
import { MIN_PEERS, sortedMedian } from './peers.ts'
import type { IndexRow } from './publish.ts'
import { eligibleReportPeer } from './reportPeers.ts'

/** A short, like-for-like margin comparison for the selected profile pages only. */
export function companyMarginPilotCopy(company: IndexRow, rows: Iterable<IndexRow>, asOf: string): string | undefined {
    if (!MARGIN_PILOT_ORGNRS.has(company.o) || company.st !== 'active'
        || company.om === undefined || !Number.isFinite(company.om)) return
    const target = eligibleReportPeer(company, asOf)
    if (!target) return
    const { period, sni } = target
    const margins: number[] = []
    for (const peer of rows) {
        if (peer.o === company.o || peer.s?.code !== sni.code || peer.s.version !== sni.version
            || peer.per?.start !== period.start || peer.per.end !== period.end
            || peer.om === undefined || !Number.isFinite(peer.om) || !eligibleReportPeer(peer, asOf)) continue
        margins.push(peer.om)
    }
    if (margins.length < MIN_PEERS) return
    const fmt = (value: number) => percent({ status: 'derived', value, formula: 'operating-margin', inputs: [] }).text
    const median = sortedMedian(margins.sort((a, b) => a - b))
    return `Rörelsemarginalen var ${fmt(company.om)} under räkenskapsåret ${periodLabel(period)}. Medianen var ${fmt(median)} bland ${margins.length.toLocaleString('sv-SE')} andra företag i Valuatums bokslutsdatabas med samma huvudbransch (SNI ${sni.code}) och bokslutsperiod.`
}
