// Factual profile summary built only from values that exist. It describes;
// it never judges (no "healthy", "risky", "strong").

import type { FiscalPeriod, PublishedCompany, Value } from './contract/types.ts'
import { compactSek, count, date, kommunName, LEGAL_FORM_TEXT, percent, periodDuration, periodLabel, STATUS_TEXT } from './format.ts'
import { fullYear } from './fiscal-period.ts'
import { metricsOf, numeric, periodsConsecutive } from './metrics.ts'

function comparable(current: FiscalPeriod, previous?: FiscalPeriod): previous is FiscalPeriod {
    return !!previous
        && current.currency === previous.currency && current.framework === previous.framework
        && current.consolidated === previous.consolidated && periodsConsecutive(current, previous)
}

const percentFormat = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percentText = (part: number) => `${percentFormat.format(part * 100)} %`

function metricChange(label: string, before: Value, after: Value, format = percent): string | undefined {
    const oldValue = numeric(before)
    const newValue = numeric(after)
    if (oldValue === undefined || newValue === undefined || !Number.isFinite(oldValue) || !Number.isFinite(newValue)) return
    const oldText = format(before).text
    const newText = format(after).text
    if (oldText === newText) return
    return `${label} ${newValue > oldValue ? 'steg' : 'sjönk'} från ${oldText} till ${newText}`
}

export function financialChange(c: PublishedCompany): string[] {
    const [current, previous] = c.record.periods
    if (!current || current.currency !== 'SEK' || !comparable(current, previous)) return []

    const sales = numeric(current.income.netSales)
    const priorSales = numeric(previous.income.netSales)
    if (sales === undefined || priorSales === undefined || !Number.isFinite(sales) || !Number.isFinite(priorSales)
        || sales <= 0 || priorSales <= 0) return []

    // Amounts are easier to read when the operating result is larger than sales.
    const useProfitAmount = [previous, current].some((p) => Math.abs(numeric(p.ratios.operatingMargin) ?? 0) > 1)
    const profitChange = useProfitAmount
        ? metricChange('rörelseresultatet', previous.income.operatingProfit, current.income.operatingProfit, compactSek)
        : metricChange('rörelsemarginalen', previous.ratios.operatingMargin, current.ratios.operatingMargin)
    const change = profitChange
        ?? metricChange('soliditeten', previous.ratios.equityRatio, current.ratios.equityRatio)
        ?? metricChange('kassalikviditeten', previous.ratios.quickRatio, current.ratios.quickRatio)
    if (!change) return []

    const salesChange = sales / priorSales - 1
    if (!Number.isFinite(salesChange)) return []
    const amount = compactSek(current.income.netSales).text
    const growth = percentText(Math.abs(salesChange))
    const salesClause = growth === '0,0 %'
        ? `var nettoomsättningen ${amount}`
        : `${salesChange > 0 ? 'ökade' : 'minskade'} nettoomsättningen med ${growth} till ${amount}`
    const result = [`Räkenskapsåret ${periodLabel(current)} ${salesClause} och ${change}.`]

    if (profitChange && !useProfitAmount) {
        const cost = numeric(current.income.rawMaterialsAndGoods)
        const priorCost = numeric(previous.income.rawMaterialsAndGoods)
        if (cost !== undefined && priorCost !== undefined && Number.isFinite(cost) && Number.isFinite(priorCost)
            && cost < 0 && priorCost < 0) {
            const share = Math.abs(cost) / sales
            const priorShare = Math.abs(priorCost) / priorSales
            if (Number.isFinite(share) && Number.isFinite(priorShare) && percentText(share) !== percentText(priorShare)) {
                result.push(`Kostnaden för råvaror, förnödenheter och handelsvaror motsvarade ${percentText(share)} av nettoomsättningen, mot ${percentText(priorShare)} året före.`)
            }
        }
    }
    return result
}

export function summarize(c: PublishedCompany): string[] {
    const r = c.record
    const out: string[] = []
    const form = LEGAL_FORM_TEXT[r.legalForm].toLowerCase()
    const where = r.municipality ? ` i ${kommunName(r.municipality.name)}` : ''
    const industry = r.sni[0]
    const ended = r.status.code === 'deregistered'
    const verb = ended ? 'var' : 'är'
    const what = industry ? ` Huvudbranschen ${verb} ${industry.label.toLowerCase()} (SNI ${industry.code}).` : ''
    const formText = r.legalForm === 'OTHER' ? 'registrerat' : `${form.endsWith('bolag') ? 'ett' : 'en'} ${form}`
    out.push(`${r.name} ${verb} ${formText}${where}.${what}`)
    if (r.status.code !== 'active' && r.status.code !== 'unknown') {
        const status = STATUS_TEXT[r.status.code].toLowerCase()
        const since = r.status.since ? ` sedan ${date(r.status.since)}` : ''
        if (ended) out.push(r.status.since ? `Företaget avregistrerades den ${date(r.status.since)}.` : 'Företaget är avregistrerat.')
        else if (r.status.code === 'bankruptcy') out.push(`Företaget är i konkurs${since}.`)
        else if (r.status.code === 'reconstruction') out.push(`Företaget genomgår en företagsrekonstruktion${since}.`)
        else out.push(`Företaget är ${status}${since}.`)
    }

    const [p, prior] = r.periods
    if (!p) {
        out.push('Det finns inget bokslut för företaget i källan.')
        return out
    }
    const m = metricsOf(p)
    const year = periodLabel(p)
    const changes = financialChange(c)
    if (changes.length) {
        out.push(...changes)
        if (c.freshness === 'stale' || c.freshness === 'aging') out.push('Det är det senaste bokslutet vi har för företaget.')
        return out
    }
    const sales = compactSek(p.income.netSales)
    const ebit = compactSek(p.income.operatingProfit)
    const showGrossProfit = sales.state === 'missing' && (numeric(p.income.grossProfit) ?? 0) !== 0
    const parts: string[] = []
    if (sales.state !== 'missing' && sales.state !== 'not_applicable') {
        let s = `nettoomsättningen ${sales.text}`
        if (comparable(p, prior)) {
            const g = percent(m.revenueGrowth)
            if (g.state === 'positive') s += `, en ökning med ${g.text} från året innan`
            else if (g.state === 'negative') s += `, en minskning med ${g.text.replace('−', '')} från året innan`
        }
        parts.push(s)
    }
    if (showGrossProfit) parts.push(`bruttoresultatet ${compactSek(p.income.grossProfit).text}`)
    if (ebit.state !== 'missing' && ebit.state !== 'not_applicable') parts.push(`rörelseresultatet ${ebit.text}`)
    const lead = p.inferredDates ? `Enligt bokslutet för ${year}` : fullYear(p)
        ? `Räkenskapsåret ${year}`
        : `Under perioden ${date(p.start)}–${date(p.end)} (${periodDuration(p)})`
    if (parts.length) out.push(`${lead} var ${parts.join(' och ')}.`)
    if (showGrossProfit) out.push('Nettoomsättningen kan inte fastställas från de tillgängliga uppgifterna.')
    const eq = percent(m.equityRatio)
    if (eq.state === 'positive' || eq.state === 'negative' || eq.state === 'zero') out.push(`Soliditeten var ${eq.text}.`)
    const emp = count(p.employees)
    if (emp.state === 'positive') out.push(`Medelantalet anställda var ${emp.text}.`)
    if (c.freshness === 'stale' || c.freshness === 'aging')
        out.push(`Det senaste bokslutet i källan avser ${year}.`)
    return out
}
