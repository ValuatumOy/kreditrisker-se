import raw from '../data/scb-margins-2025.json' with { type: 'json' }
import type { PublishedCompany } from './contract/types.ts'
import { numeric } from './metrics.ts'
import { fullYear } from './fiscal-period.ts'

export const SCB_SOURCE = 'https://www.statistikdatabasen.scb.se/pxweb/sv/ssd/START__NV__NV0109__NV0109O/BNT01SNI2025/'
export const SCB_YEAR = 2025
export interface ScbBand { key: string; label: string; n: number; q1: number; median: number; q3: number }
export interface ScbSector { code: string; name: string; bands: ScbBand[] }
export interface ScbComparison { sector: ScbSector; band: ScbBand; name: string; employees: number; sales: number; profit: number; margin: number }
const labels = ['Alla storlekar', '0 anställda', '1–4 anställda', '5–9 anställda', '10–19 anställda', '20–49 anställda', '50–99 anställda', '100–199 anställda', '200–499 anställda', 'Minst 500 anställda']
const sectors = new Map<string, ScbSector>(Object.entries(raw).map(([code, sector]) => [code, {
    code, name: sector.name,
    bands: Object.entries(sector.rows).map(([key, row]) => ({ key, label: labels[Number(key)], n: row[0], q1: row[1] / 100, median: row[2] / 100, q3: row[3] / 100 })),
}]))
export const scbSector = (code: string): ScbSector | undefined => sectors.get(code)
export const scbSectors = (): ScbSector[] => [...sectors.values()]

export function scbComparison(company: PublishedCompany): ScbComparison | null {
    const r = company.record
    const p = r.periods[0]
    const sni = r.sni[0]
    if (r.synthetic || r.status.code !== 'active' || !company.quality.indexable || company.freshness !== 'current'
        || !p || p.currency !== 'SEK' || p.consolidated || !fullYear(p) || p.start !== '2025-01-01' || p.end !== '2025-12-31'
        || sni?.version !== 'SNI2025' || (r.legalForm !== 'AB' && r.legalForm !== 'EK')) return null
    const sector = scbSector(sni.code)
    const employees = numeric(p.employees), sales = numeric(p.income.netSales), profit = numeric(p.income.operatingProfit), margin = numeric(p.ratios.operatingMargin)
    if (!sector || employees === undefined || !Number.isInteger(employees) || employees < 0
        || sales === undefined || !Number.isFinite(sales) || sales < 10_000 || profit === undefined || !Number.isFinite(profit)
        || margin === undefined || !Number.isFinite(margin) || Math.abs(profit / sales - margin) > 0.0005) return null
    const key = employees === 0 ? '1' : String(2 + [4, 9, 19, 49, 99, 199, 499].filter(max => employees > max).length)
    const band = sector.bands.find(b => b.key === key)
    if (!band || band.n < 10) return null
    return { sector, band, name: r.name, employees, sales, profit, margin }
}
