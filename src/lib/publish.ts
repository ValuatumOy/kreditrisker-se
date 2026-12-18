// Turns a release into everything the pages need: canonical paths, redirects,
// quality verdicts, hubs and rankings. Pure; no IO.

import { FLAGS, SITE } from '../config/site.ts'
import type { CompanyRecord, CompanyStatusCode, Freshness, Municipality, PublishedCompany, SniCode, SourceRef } from './contract/types.ts'
import { freshnessOf } from './freshness.ts'
import { fullYear, type Period } from './fiscal-period.ts'
import { metricsOf, numeric, periodsConsecutive, type MetricKey } from './metrics.ts'
import type { Release } from './pipeline.ts'
import { assessQuality } from './quality.ts'
import { slugify } from './slug.ts'

export const companyPath = (orgnr: string, slug: string) => `/foretag/${orgnr}/${slug}/`

/** A hub page is indexable only with at least this many indexable profiles. */
export const MIN_HUB_COMPANIES = 3
/** Rankings list only indexable profiles, and need at least this many entries. */
export const MIN_RANKING_ENTRIES = 3

/**
 * One slim line per company in the whole directory. Hubs, rankings, sitemaps,
 * search and related links are built from these, so a partial build (only the
 * companies that changed, as on the Finnish and Danish sites) still lists every
 * company. Full records are needed only for the pages being built.
 */
export interface IndexRow {
    /** orgnr */
    o: string
    /** name, former names */
    n: string
    f?: string
    /** canonical path, and old paths that redirect to it */
    p: string
    rf: string[]
    st: CompanyStatusCode
    /** Source's procedure start date and status provenance; absent in older index rows. */
    ss?: string
    sr?: SourceRef
    k?: Municipality
    s?: SniCode
    fr: Freshness
    /** indexable, meets content threshold, synthetic */
    ix: boolean
    q: boolean
    syn: boolean
    /** Canonical HTML verified index,follow; persisted after deployment, absent for legacy rows. */
    sm?: true
    /** Source save revision actually rendered and verified; null = rendered with unknown source revision. */
    rv?: string | null
    /** Verified profile template revision, independent of source save time. */
    tpl?: number
    /** Preserve the model reference when the status comes from a different source. */
    fid?: string
    /** Fingerprint of the significant source content rendered at the canonical URL. */
    ch?: string
    /** Date visible content at this canonical URL last changed, set after HTML verification. */
    lm?: string
    /** newest period */
    per?: Period & { filedAt?: string }
    /** newest-period figures: net sales (and prior year), employees */
    ns?: number
    nsp?: number
    emp?: number
    /** metrics: operating margin, equity ratio, revenue growth (fractions) */
    om?: number
    er?: number
    rg?: number
    /** Additional report percentages from the same model and fiscal period. */
    fc?: number
    roi?: number
    ri?: number
    /** import date, fallback for older sitemap rows */
    im: string
    /** when the company's data was last saved in Valuatum (ISO), from get_static_params */
    up?: string
}

export const RECENT_LIMIT = 100

/** "Senast uppdaterade": profiles that pass the index threshold, newest save first. */
export function recentlyUpdated(rows: IndexRow[], limit = RECENT_LIMIT): IndexRow[] {
    return rows.filter((r) => r.up && r.q).sort((a, b) => b.up!.localeCompare(a.up!) || a.n.localeCompare(b.n, 'sv')).slice(0, limit)
}

/** Indexable companies in a hub with a fresh latest financial period. */
export function freshFinancialCompanies(rows: IndexRow[], limit = 5): IndexRow[] {
    return rows.filter((r) => r.q && r.fr === 'current' && r.per)
        .sort((a, b) => (b.per!.filedAt ?? b.per!.end).localeCompare(a.per!.filedAt ?? a.per!.end) || a.n.localeCompare(b.n, 'sv'))
        .slice(0, limit)
}

export function toRow(c: PublishedCompany): IndexRow {
    const r = c.record
    const [p, prior] = r.periods
    const row: IndexRow = { o: r.orgnr, n: r.name, p: c.path, rf: c.redirectsFrom, st: r.status.code, fr: c.freshness, ix: c.quality.indexable, q: c.quality.meetsThreshold, syn: r.synthetic, im: r.provenance.importedAt.slice(0, 10) }
    row.ss = r.status.since
    row.sr = r.status.source
    if (r.formerNames.length) row.f = r.formerNames.map((x) => x.name).join(' ')
    if (r.municipality) row.k = r.municipality
    if (r.sni[0]) row.s = r.sni[0]
    if (p) {
        const m = metricsOf(p)
        row.per = { start: p.start, end: p.end, months: p.months, inferredDates: p.inferredDates, ...(p.filedAt ? { filedAt: p.filedAt } : {}) }
        row.ns = numeric(p.income.netSales)
        row.nsp = numeric(prior?.income.netSales)
        row.emp = numeric(p.employees)
        row.om = numeric(m.operatingMargin)
        row.er = numeric(m.equityRatio)
        // The growth list compares two directly consecutive 12-month years only.
        if (row.ns !== undefined && row.nsp !== undefined && periodsConsecutive(p, prior)) row.rg = numeric(m.revenueGrowth)
    }
    return JSON.parse(JSON.stringify(row)) // drop undefined keys
}

export interface Hub {
    kind: 'bransch' | 'kommun'
    slug: string
    name: string
    code: string
    detail?: string
    /** Every company in the hub, largest net sales first. */
    companies: IndexRow[]
    indexable: boolean
    /** Enough threshold-passing profiles to be a useful page (ignores synthetic flag). */
    substantial: boolean
}

export interface Ranking {
    slug: string
    title: string
    metric: 'netSales' | MetricKey
    description: string
    rule: string
    entries: { company: IndexRow; value: number; periodEnd: string }[]
}

export interface Site {
    /** Companies whose pages are built in this run. */
    companies: PublishedCompany[]
    byOrgnr: Map<string, PublishedCompany>
    /** The whole directory. */
    rows: IndexRow[]
    redirects: { from: string; to: string }[]
    industries: Hub[]
    municipalities: Hub[]
    rankings: Ranking[]
    releaseId: string
    synthetic: boolean
}

export function publishCompany(record: CompanyRecord, slugHistory: string[] | undefined, asOf: string): PublishedCompany {
    const slug = slugify(record.name)
    const path = companyPath(record.orgnr, slug)
    const old = new Set([...(slugHistory ?? []), ...record.formerNames.map((f) => slugify(f.name))])
    old.delete(slug)
    const freshness = freshnessOf(record, asOf)
    return {
        record,
        slug,
        path,
        redirectsFrom: [...old].map((s) => companyPath(record.orgnr, s)),
        freshness,
        quality: assessQuality(record, freshness, { publishSoleTraders: FLAGS.publishSoleTraders }),
    }
}

function hubs(kind: Hub['kind'], rows: IndexRow[]): Hub[] {
    const groups = new Map<string, Hub>()
    for (const c of rows) {
        const key = kind === 'bransch' ? c.s && { code: c.s.code, name: c.s.label, detail: c.s.version } : c.k && { code: c.k.code, name: c.k.name, detail: c.k.county }
        if (!key) continue
        const slug = kind === 'bransch' ? `${key.code}-${slugify(key.name)}` : slugify(key.name)
        const hub = groups.get(slug) ?? { kind, slug, name: key.name, code: key.code, detail: key.detail, companies: [], indexable: false, substantial: false }
        hub.companies.push(c)
        groups.set(slug, hub)
    }
    for (const h of groups.values()) {
        h.companies.sort((a, b) => (b.ns ?? -1) - (a.ns ?? -1) || a.n.localeCompare(b.n, 'sv'))
        h.indexable = h.companies.filter((c) => c.ix).length >= MIN_HUB_COMPANIES
        h.substantial = h.companies.filter((c) => c.q).length >= MIN_HUB_COMPANIES
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'sv'))
}

const RANKINGS: Omit<Ranking, 'entries'>[] = [
    {
        slug: 'storst-omsattning',
        title: 'Störst omsättning',
        metric: 'netSales',
        description: 'Företagen med högst nettoomsättning i sitt senaste bokslut.',
        rule: 'Senaste bokslut, 12 månader, inte äldre än 19 månader. Koncernbokslut räknas separat från moderbolag.',
    },
    {
        slug: 'snabbast-vaxande',
        title: 'Snabbast växande',
        metric: 'revenueGrowth',
        description: 'Högst omsättningstillväxt mellan de två senaste jämförbara räkenskapsåren.',
        rule: 'Kräver två på varandra följande 12-månadersår och minst 5 Mkr i omsättning det tidigare året.',
    },
    {
        slug: 'hogst-soliditet',
        title: 'Högst soliditet',
        metric: 'equityRatio',
        description: 'Störst andel eget kapital och obeskattade reserver av balansomslutningen.',
        rule: 'Senaste bokslut, minst 5 Mkr i nettoomsättning, så att vilande bolag inte dominerar listan.',
    },
    {
        slug: 'hogst-rorelsemarginal',
        title: 'Högst rörelsemarginal',
        metric: 'operatingMargin',
        description: 'Störst rörelseresultat i förhållande till nettoomsättningen.',
        rule: 'Senaste bokslut, 12 månader, minst 5 Mkr i nettoomsättning.',
    },
]

const RANK_FIELD = { netSales: 'ns', revenueGrowth: 'rg', equityRatio: 'er', operatingMargin: 'om' } as const

function rankings(rows: IndexRow[]): Ranking[] {
    const eligible = rows.filter((c) => c.q && c.fr === 'current' && fullYear(c.per))
    return RANKINGS.map((def) => {
        const floor = def.metric === 'revenueGrowth' ? 'nsp' : def.metric === 'netSales' ? null : 'ns'
        const entries = eligible
            .map((company) => {
                if (floor && (company[floor] ?? 0) < 5_000_000) return null
                const value = company[RANK_FIELD[def.metric as keyof typeof RANK_FIELD]]
                return value === undefined ? null : { company, value, periodEnd: company.per!.end }
            })
            .filter((e): e is NonNullable<typeof e> => e !== null)
            .sort((a, b) => b.value - a.value)
            .slice(0, 50)
        return { ...def, entries }
    })
}

/** Publishable companies of a release, sorted by name. */
export function publishAll(release: Release, asOf: string = SITE.asOf): PublishedCompany[] {
    return release.companies
        .map((r) => publishCompany(r, release.slugHistory[r.orgnr], asOf))
        .filter((c) => c.quality.publishable)
        .sort((a, b) => a.record.name.localeCompare(b.record.name, 'sv'))
}

export function buildSite(pages: PublishedCompany[], rows: IndexRow[], releaseId: string): Site {
    rows = [...rows].sort((a, b) => a.n.localeCompare(b.n, 'sv'))
    return {
        companies: pages,
        byOrgnr: new Map(pages.map((c) => [c.record.orgnr as string, c])),
        rows,
        redirects: rows.flatMap((c) => [...c.rf.map((from) => ({ from, to: c.p })), { from: `/foretag/${c.o}/`, to: c.p }]),
        industries: hubs('bransch', rows),
        municipalities: hubs('kommun', rows),
        rankings: rankings(rows),
        releaseId,
        synthetic: rows.some((c) => c.syn),
    }
}

const hubLookups = new WeakMap<Site, { industries: Map<string, Hub>; municipalities: Map<string, Hub> }>()

// Per hub: the threshold-passing companies in list order, and every company's place in the list.
const peerCache = new WeakMap<Hub, { peers: IndexRow[]; at: number[]; place: Map<string, number> }>()

/** The `n` threshold-passing companies closest to `orgnr` in the hub's list (ordered by net sales). */
function neighbours(hub: Hub | undefined, orgnr: string, n: number, seen: Set<string>): IndexRow[] {
    if (!hub || n <= 0) return []
    let cache = peerCache.get(hub)
    if (!cache) {
        const place = new Map(hub.companies.map((x, i) => [x.o, i]))
        // Direct profile links should lead to profiles that are currently
        // indexable. Hub membership alone also includes aging and noindex rows.
        const peers = hub.companies.filter((x) => x.q && x.ix && x.fr === 'current' && !x.syn && Boolean(x.p))
        peerCache.set(hub, (cache = { peers, at: peers.map((x) => place.get(x.o)!), place }))
    }
    const { peers, at } = cache
    const here = cache.place.get(orgnr) ?? 0
    // First peer at or after this company, then walk outwards, nearest first.
    let lo = 0
    let hi = peers.length
    while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (at[mid] < here) lo = mid + 1
        else hi = mid
    }
    lo = hi - 1
    const out: IndexRow[] = []
    while (out.length < n && (lo >= 0 || hi < peers.length)) {
        const below = lo >= 0 && (hi >= peers.length || here - at[lo] <= at[hi] - here)
        const x = below ? peers[lo--] : peers[hi++]
        if (seen.has(x.o)) continue
        seen.add(x.o)
        out.push(x)
    }
    return out
}

/**
 * Internal links from a profile: the companies nearest in size in its industry,
 * then in its municipality. Neighbours rather than the top of each list, so
 * every profile that passes the threshold is linked from its peers and not
 * only from a hub page. Profiles below the threshold are not linked to.
 */
export function relatedCompanies(site: Site, c: PublishedCompany, limit = 8): IndexRow[] {
    const r = c.record
    let lookup = hubLookups.get(site)
    if (!lookup) {
        const firstByCode = (hubs: Hub[]) => {
            const result = new Map<string, Hub>()
            for (const hub of hubs) if (!result.has(hub.code)) result.set(hub.code, hub)
            return result
        }
        lookup = { industries: firstByCode(site.industries), municipalities: firstByCode(site.municipalities) }
        hubLookups.set(site, lookup)
    }
    const ind = r.sni[0] && lookup.industries.get(r.sni[0].code)
    const kom = r.municipality && lookup.municipalities.get(r.municipality.code)
    const seen = new Set<string>([r.orgnr])
    const out = neighbours(ind || undefined, r.orgnr, kom ? Math.ceil(limit * 0.6) : limit, seen)
    out.push(...neighbours(kom || undefined, r.orgnr, limit - out.length, seen))
    // A small municipality leaves room for more of the industry.
    out.push(...neighbours(ind || undefined, r.orgnr, limit - out.length, seen))
    return out
}

/** A full build from one release: every company is both a page and an index row. */
export function siteFromRelease(release: Release, asOf: string = SITE.asOf): Site {
    const pages = publishAll(release, asOf)
    return buildSite(pages, pages.map(toRow), release.manifest.releaseId)
}
