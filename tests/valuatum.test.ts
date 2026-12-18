// Valuatum REST bundle -> contract record, and the fetch stage that turns a
// batch list into pages plus a merged directory index. The fixture has the
// shape of a real /rest/modeldata + /rest/company response (values in millions).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { BALANCE_VARS, INCOME_VARS, mapBundle, RATIO_VARS } from '../src/lib/valuatum/map.ts'
import { batchMode, readParams, selectBatch } from '../src/lib/valuatum/params.ts'
import { publishCompany, recentlyUpdated, toRow, type IndexRow } from '../src/lib/publish.ts'
import { validateRecord } from '../src/lib/contract/validate.ts'
import type { Bundle } from '../src/lib/valuatum/api.ts'
import { metricsOf, numeric } from '../src/lib/metrics.ts'
import { percent, periodDuration } from '../src/lib/format.ts'
import { fullYear } from '../src/lib/fiscal-period.ts'
import { eligibleReportPeer } from '../src/lib/reportPeers.ts'
import { reportPeerValues } from '../src/lib/valuatum/report-peer-values.ts'
import { benchmark } from '../src/lib/peers.ts'
import { companyPilotCopy } from '../src/lib/company-pilot-copy.ts'
import { summarize } from '../src/lib/summary.ts'

const ROOT = path.join(import.meta.dirname, '..')
const bundle = (): Bundle => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures-api-bundle.json'), 'utf8'))
const opts = { batchId: 't', importedAt: '2026-10-02T00:00:00Z' }

test('maps a REST bundle to a valid record', () => {
    const res = mapBundle(bundle(), opts)
    assert.ok(res.ok)
    const r = res.record
    assert.deepEqual(validateRecord(r).errors, [])
    assert.equal(r.orgnr, '5569876542')
    assert.equal(r.legalForm, 'AB')
    assert.equal(r.status.code, 'active')
    assert.deepEqual(r.municipality, { code: '2480', name: 'Umeå', county: 'Västerbottens län' })
    assert.deepEqual(r.sni[0], { version: 'SNI2025', code: '47789', label: 'Övrig specialiserad detaljhandel' })
    assert.deepEqual(r.periods.map((p) => p.end), ['2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31', '2021-12-31', '2020-12-31'])
    const p24 = r.periods[1]
    assert.deepEqual(p24.income.netSales, { status: 'reported', value: 5_902_461_000, source: r.status.source })
    assert.ok(p24.income.wagesAndSalaries.status === 'reported' && p24.income.wagesAndSalaries.value < 0, 'costs keep the negative sign of the source')
    assert.deepEqual(p24.balance.untaxedReserves, { status: 'reported', value: 0, source: r.status.source }, 'the backend stores no zeros: absent reserves next to a balance sheet are 0')
    assert.equal(numeric(p24.income.profitAfterFinancialItems), 0, 'so is every other absent item')
    assert.equal(p24.months, 12)
})

test('absent items are 0 in every period that has data; absent ratios stay missing', () => {
    const b = bundle()
    delete b.modeldata.dataMap['2024'][BALANCE_VARS.inventories]
    delete b.modeldata.dataMap['2024'][INCOME_VARS.netSales]
    delete b.modeldata.dataMap['2024'][RATIO_VARS.equityRatio]
    const row22 = b.modeldata.dataMap['2022']
    for (const name of Object.values(INCOME_VARS)) delete row22[name]
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    const [, p24, , p22] = res.record.periods
    assert.equal(numeric(p24.balance.inventories), 0)
    assert.equal(numeric(p24.income.netSales), 0)
    assert.deepEqual(p24.ratios.equityRatio, { status: 'missing', reason: 'not_in_source' })
    assert.equal(p22.end, '2022-12-31')
    assert.equal(numeric(p22.income.netProfit), 0, 'a balance-only year has a zero income statement, as on the CV page')
})

test('actual Swedish fiscal dates override an incorrect default 12 without annualising sales', () => {
    for (const [start, end, expected, length] of [
        [20240901, 20251231, '2024-09-01', '16 månader'],
        ['2024-07-01', '2025-12-31', '2024-07-01', '18 månader'],
        [20250201, 20251231, '2025-02-01', '11 månader'],
        [20250108, 20251231, '2025-01-08', '358 dagar'],
    ] as const) {
        const b = bundle()
        Object.assign(b.modeldata.dataMap['2025'], {
            ns: 349.021178, cr_fiscal_year_start: start, cr_fiscal_year_end: end,
            cr_fiscal_period_length: 12, cr_roi_percent_corrected: 0.2, ns_growth: 0.01,
        })
        const parsed = mapBundle(b, opts)
        assert.ok(parsed.ok)
        assert.deepEqual(validateRecord(parsed.record).errors, [])
        const current = parsed.record.periods[0]
        assert.equal(current.start, expected)
        assert.equal(current.end, '2025-12-31')
        assert.equal(periodDuration(current), length)
        assert.equal(fullYear(current), false)
        assert.equal(numeric(current.income.netSales), 349021178)
        assert.equal(numeric(current.ratios.revenueGrowth), undefined)
        assert.deepEqual(parsed.peers, {})
        const company = publishCompany(parsed.record, undefined, '2026-10-23')
        const row = toRow(company)
        assert.equal(row.rg, undefined)
        assert.equal(eligibleReportPeer(row, '2026-10-23'), undefined)
        assert.equal(companyPilotCopy(company, []), null)
        assert.equal(benchmark({ companies: Array(12).fill(row) } as Parameters<typeof benchmark>[0], row), null)
        assert.ok(summarize(company).join(' ').includes(length))
    }
})

test('a complete leap year remains eligible, but growth from a shortened prior year does not', () => {
    const b = bundle()
    Object.assign(b.modeldata.dataMap['2025'], { cr_fiscal_year_start: 20230301, cr_fiscal_year_end: 20240229, ns_growth: 0.15 })
    Object.assign(b.modeldata.dataMap['2024'], { cr_fiscal_year_start: 20221101, cr_fiscal_year_end: 20230228 })
    const result = mapBundle(b, opts)
    assert.ok(result.ok)
    const [current, previous] = result.record.periods
    assert.equal(fullYear(current), true)
    assert.equal(periodDuration(current), '12 månader')
    assert.equal(periodDuration(previous), '4 månader')
    assert.equal(numeric(current.ratios.revenueGrowth), undefined)
})

test('a same-day prior balance is not a fiscal year and does not invalidate later accounts', () => {
    const b = bundle()
    Object.assign(b.modeldata.dataMap['2024'], { cr_fiscal_year_start: 20241231, cr_fiscal_year_end: 20241231 })
    const result = mapBundle(b, opts)
    assert.ok(result.ok)
    assert.equal(result.record.periods[0].end, '2025-12-31')
    assert.equal(result.record.periods[1].end, '2023-12-31')
    assert.equal(numeric(result.record.periods[0].ratios.revenueGrowth), undefined)
    assert.deepEqual(validateRecord(result.record).errors, [])
})

test('rejects invalid explicit dates instead of manufacturing an annual period', () => {
    for (const start of [20250229, 20261301, 20251231, 20260101, 20240101, 20240627]) {
        const b = bundle()
        Object.assign(b.modeldata.dataMap['2025'], { cr_fiscal_year_start: start, cr_fiscal_year_end: 20251231 })
        assert.equal(mapBundle(b, opts).ok, false)
    }
})

test('adds the three report ratios from the same confirmed full-year statement only', () => {
    const b = bundle()
    const model = b.modeldata.dataMap['2025']
    Object.assign(model, {
        cr_fiscal_year_end: 20251231,
        cr_fiscal_period_length: 12,
        text_fas_vtp: 'v',
        cr_financing_costs_percent: 0,
        cr_roi_percent_corrected: 0.25,
        cr_relative_indebtedness: 0.17,
    })
    const parsed = mapBundle(b, opts)
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.peers, { fc: 0, roi: 0.25, ri: 0.17 })

    model.text_fas_vtp = 'p'
    const provisional = mapBundle(b, opts)
    assert.ok(provisional.ok)
    assert.deepEqual(provisional.peers, {})

    model.text_fas_vtp = 'v'
    model.cr_fiscal_year_start = 20250201
    const differentPeriod = mapBundle(b, opts)
    assert.ok(differentPeriod.ok)
    assert.deepEqual(differentPeriod.peers, {})

    delete model.cr_fiscal_year_start
    assert.deepEqual(reportPeerValues(model, parsed.record.periods[0]), {})
    const unverified = mapBundle(b, opts)
    assert.ok(unverified.ok)
    const row = toRow(publishCompany(unverified.record, undefined, '2026-10-23'))
    assert.equal(periodDuration(unverified.record.periods[0]), 'längd okänd')
    assert.equal(fullYear(row.per), false)
    assert.equal(eligibleReportPeer(row, '2026-10-23'), undefined)
    assert.deepEqual(unverified.peers, {})
})

test('absent net sales with positive or negative gross profit are uncertain, per period', () => {
    for (const gross of [28.642, -2.5, 0.009]) {
        const b = bundle()
        const row = b.modeldata.dataMap['2025']
        delete row[INCOME_VARS.netSales]
        row[INCOME_VARS.grossProfit] = gross
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        const [latest, prior] = res.record.periods
        assert.deepEqual(latest.income.netSales, { status: 'missing', reason: 'not_in_source' })
        assert.equal(numeric(latest.income.grossProfit), Math.round(gross * 1e6))
        assert.equal(numeric(prior.income.netSales), 5_902_461_000, 'other periods retain their source sales')
        assert.deepEqual(validateRecord(res.record).errors, [])
    }
})

test('zero/missing gross profit keeps omitted sales at zero; explicit sales always take precedence', () => {
    for (const [sales, gross, expected] of [
        [undefined, undefined, 0],
        [undefined, 0, 0],
        [0, 28.642, 0],
        [3.5, 28.642, 3_500_000],
    ] as const) {
        const b = bundle()
        const row = b.modeldata.dataMap['2025']
        delete row[INCOME_VARS.netSales]
        delete row[INCOME_VARS.grossProfit]
        if (sales !== undefined) row[INCOME_VARS.netSales] = sales
        if (gross !== undefined) row[INCOME_VARS.grossProfit] = gross
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        assert.equal(numeric(res.record.periods[0].income.netSales), expected)
    }
})

test('nine observed missing-sales cases do not confirm a 100% decline in any mapped view', () => {
    const cases = [
        ['5561935056', '2023-12-31', 11.570839],
        ['5562023159', '2023-12-31', 119.088471],
        ['5563468064', '2023-12-31', 5.330682],
        ['5564385846', '2023-08-31', 3.411664],
        ['5564563954', '2025-04-30', 1.722108],
        ['5565916151', '2023-08-31', undefined],
        ['5566603204', '2022-12-31', undefined],
        ['5566802277', '2025-02-28', 3.519976],
        ['5568907264', '2025-02-28', 2.215087],
    ] as const
    for (const [orgnr, end, gross] of cases) {
        const b = bundle()
        b.companies[0].companyCode = orgnr
        const year = Number(end.slice(0, 4))
        const priorEnd = new Date(Date.UTC(year - 1, Number(end.slice(5, 7)), 0)).toISOString().slice(0, 10)
        b.modeldata.dataMap = {
            [year]: { ebit: 1, ns_growth: -1, cr_fiscal_year_end: Number(end.replaceAll('-', '')), ...(gross === undefined ? {} : { cr_gross_profit: gross }) },
            [year - 1]: { ns: 10, cr_fiscal_year_end: Number(priorEnd.replaceAll('-', '')) },
        }
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        const p = res.record.periods[0]
        assert.equal(p.income.netSales.status, gross === undefined ? 'reported' : 'missing', orgnr)
        if (gross === undefined) assert.equal(numeric(p.income.netSales), 0, 'amount fallback remains unchanged')
        assert.deepEqual(metricsOf(p).revenueGrowth, { status: 'missing', reason: 'not_in_source' }, orgnr)
        assert.equal(percent(p.ratios.revenueGrowth).state, 'missing', 'the financial table formats this shared ratio as missing')
        assert.equal(numeric(p.ratios.revenueGrowth), undefined, 'the KPI has no numeric growth badge')
        const company = publishCompany(res.record, undefined, '2026-10-23')
        assert.doesNotMatch(summarize(company).join(' '), /en ökning|en minskning/, orgnr)
        assert.equal(toRow(company).rg, undefined, orgnr)
    }
})

test('growth retains the API ratio for explicit annual sales, including an explicit zero', () => {
    for (const [sales, growth] of [[12, 0.2], [0, -1]] as const) {
        const b = bundle()
        Object.assign(b.modeldata.dataMap['2025'], { ns: sales, ns_growth: growth })
        b.modeldata.dataMap['2024'].ns = 10
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        assert.equal(numeric(res.record.periods[0].ratios.revenueGrowth), growth)
        assert.equal(numeric(res.record.periods[0].income.netSales), sales * 1e6)
        assert.match(summarize(publishCompany(res.record, undefined, '2026-10-23')).join(' '), sales === 0 ? /en minskning med 100,0 %/ : /ökade nettoomsättningen med 20,0 %/)
    }
})

test('growth requires a reported sales input in the actual preceding annual period', () => {
    const mutations: ((b: Bundle) => void)[] = [
        (b) => { delete b.modeldata.dataMap['2024'].ns },
        (b) => { delete b.modeldata.dataMap['2024'] },
        (b) => { b.modeldata.dataMap['2024'] = {} },
        (b) => { b.modeldata.dataMap['2024'].cr_fiscal_year_end = 20240630 },
        (b) => { b.modeldata.dataMap['2024'].cr_fiscal_year_start = 20240701 },
        (b) => { b.modeldata.dataMap['2025'].cr_fiscal_year_start = 20250701 },
        (b) => { delete b.modeldata.dataMap['2024'].cr_fiscal_year_start },
        (b) => { b.modeldata.dataMap['2024'].ns = '0' },
        (b) => { b.modeldata.dataMap['2024'].ns = 0 },
        (b) => { b.modeldata.dataMap['2025'].ns = NaN },
    ]
    for (const mutate of mutations) {
        const b = bundle()
        b.modeldata.dataMap['2025'].ns_growth = 0.2
        mutate(b)
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        assert.deepEqual(res.record.periods[0].ratios.revenueGrowth, { status: 'missing', reason: 'not_in_source' })
        assert.doesNotMatch(summarize(publishCompany(res.record, undefined, '2026-10-23')).join(' '), /en ökning|en minskning/)
    }
})

test('function-format costs do not turn unreported depreciation into a zero or a verified EBITDA', () => {
    for (const depreciation of [undefined, 0, -1.016804]) {
        const b = bundle()
        const row = b.modeldata.dataMap['2025']
        row[INCOME_VARS.costOfGoodsSold] = -56.535179
        row[INCOME_VARS.ebitda] = 2.36588
        delete row[INCOME_VARS.depreciation]
        if (depreciation !== undefined) row[INCOME_VARS.depreciation] = depreciation
        const res = mapBundle(b, opts)
        assert.ok(res.ok)
        const p = res.record.periods[0]
        if (depreciation === undefined) {
            assert.deepEqual(p.income.depreciation, { status: 'missing', reason: 'not_in_source' })
            assert.deepEqual(p.income.ebitda, { status: 'missing', reason: 'not_in_source' })
        } else {
            assert.equal(numeric(p.income.depreciation), Math.round(depreciation * 1e6))
            assert.equal(numeric(p.income.ebitda), 2_365_880)
        }
        assert.deepEqual(validateRecord(res.record).errors, [])
    }
})

test('omitted functional cost rows cannot bypass missing-depreciation checks beside equipment', () => {
    const b = bundle()
    const row = b.modeldata.dataMap['2025']
    for (const key of ['depreciation', 'costOfGoodsSold', 'sellingExpenses', 'administrativeExpenses'] as const)
        delete row[INCOME_VARS[key]]
    row[BALANCE_VARS.machineryAndEquipment] = 4.786172
    row[INCOME_VARS.ebitda] = 2.36588
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    assert.deepEqual(res.record.periods[0].income.ebitda, { status: 'missing', reason: 'not_in_source' })
    assert.deepEqual(res.record.periods[0].income.depreciation, { status: 'missing', reason: 'not_in_source' })
})

test('uncertain sales do not become a zero claim or a sales-ranking value; summary names gross profit', () => {
    const b = bundle()
    const row = b.modeldata.dataMap['2025']
    delete row[INCOME_VARS.netSales]
    row[INCOME_VARS.grossProfit] = 28.642
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    const company = publishCompany(res.record, undefined, '2026-10-14')
    const text = summarize(company).join(' ')
    assert.match(text, /bruttoresultatet 28,6 Mkr/)
    assert.match(text, /Nettoomsättningen kan inte fastställas/)
    assert.doesNotMatch(text, /nettoomsättningen 0|nettoomsättningen 28,6|en ökning|en minskning/)
    assert.equal(toRow(company).ns, undefined)
    assert.equal(toRow(company).rg, undefined, 'unverified sales cannot enter the sales-growth ranking either')
})

test('rejects bundles that are not Swedish companies', () => {
    const b = bundle()
    b.companies[0].companyCode = '13590400'
    assert.equal(mapBundle(b, opts).ok, false)
    const c = bundle()
    c.modeldata.currency = 'DKK'
    assert.equal(mapBundle(c, opts).ok, false)
})

test('employees use reported headcount and never a payroll-based estimate', () => {
    const b = bundle()
    b.modeldata.dataMap['2025'].cr_employees = 193
    b.modeldata.dataMap['2025'].cr_employees_adjusted = 1984.19128
    delete b.modeldata.dataMap['2024'].cr_employees
    b.modeldata.dataMap['2024'].cr_employees_adjusted = 1993.77464
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    assert.equal(numeric(res.record.periods[0].employees), 193)
    b.modeldata.dataMap['2025'].cr_employees = 0.5
    const partTime = mapBundle(b, opts)
    assert.ok(partTime.ok)
    assert.equal(numeric(partTime.record.periods[0].employees), 0.5)
    assert.deepEqual(res.record.periods[1].employees, { status: 'missing', reason: 'not_in_source' })
    assert.doesNotMatch(summarize(publishCompany(res.record, undefined, '2026-10-21')).join(' '), /1[\s\u00a0]?984|1[\s\u00a0]?994/)
})

test('real Swedish sample: fiscal dates, SEK units and the CV ratios', () => {
    const sample: Bundle = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample', 'api-cache', '52.json'), 'utf8'))
    const res = mapBundle(sample, opts)
    assert.ok(res.ok)
    assert.deepEqual(validateRecord(res.record).errors, [])
    const [p, prior] = res.record.periods
    assert.equal(p.start, '2025-07-01')
    assert.equal(p.end, '2026-06-30')
    assert.equal(numeric(p.income.netSales), 427_568_195)
    assert.equal(numeric(p.income.operatingProfit), 43_049_755)
    assert.equal(numeric(p.employees), 52)
    const m = metricsOf(p)
    assert.equal(percent(m.revenueGrowth).text, '20,9 %')
    assert.equal(percent(m.equityRatio).text, '45,6 %')
    assert.equal(percent(m.quickRatio, 0).text, '213 %')
    assert.equal(numeric(prior.income.netSales), 353_606_490)
    assert.equal(numeric(p.balance.longTermLiabilities), 0, 'absent from the balance sheet, so 0 as on the CV page')
    const p21 = res.record.periods.find((p) => p.end === '2022-06-30')!
    assert.equal(numeric(p21.income.profitAfterFinancialItems), 20_872_689)
})

test('after-financial-items result never falls back to a result after appropriations', () => {
    const b = bundle()
    Object.assign(b.modeldata.dataMap['2025'], { pre_tax_profit: 1, cr_pre_tax_profit: 1 })
    delete b.modeldata.dataMap['2025'].cr_pre_tax_profit_less_eo
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    assert.equal(numeric(res.record.periods[0].income.profitAfterFinancialItems), 0, 'absent, so 0, never the result after appropriations')
    assert.equal(metricsOf(res.record.periods[0]).profitMargin.status, 'missing')
})

test('register metadata: absent municipality, unallocated SNI and hyphenated orgnr are accepted', () => {
    const b = bundle()
    delete b.companies[0].companyData!.KOTIPAIKKA
    b.companies[0].industryCode = '0000'
    b.companies[0].companyCode = '556987-6542'
    const res = mapBundle(b, opts)
    assert.ok(res.ok)
    assert.deepEqual(validateRecord(res.record).errors, [])
    assert.equal(res.record.municipality, undefined)
    assert.deepEqual(res.record.sni, [])
    assert.equal(res.record.orgnr, '5569876542')
})

test('static params: orgnr parsed, group-account K codes skipped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-params-'))
    const f = path.join(dir, 'p.txt')
    fs.writeFileSync(f, '900001\ttestbolaget\tTestbolaget Norrland AB\t47599\t556987-6542\n900002\ttestbolaget\tTestbolaget Norrland AB\t47599\t5569876542K\n')
    assert.deepEqual(readParams(f), [{ fid: '900001', name: 'Testbolaget Norrland AB', orgnr: '5569876542', sni: '47599' }])
    fs.writeFileSync(f, '900001\ttestbolaget\tTestbolaget Norrland AB\t47599\t556987-6542\t1791500000000\n')
    assert.equal(readParams(f)[0].updatedAt, new Date(1791500000000).toISOString(), 'sixth column: model save time')
})

test('senast uppdaterade: threshold-passing rows with a save time, newest first', () => {
    const row = (o: string, up: string | undefined, q = true) => ({ o, n: o, p: `/foretag/${o}/x/`, rf: [], st: 'active', fr: 'current', ix: q, q, syn: false, im: '2026-10-09', ...(up ? { up } : {}) }) as IndexRow
    const rows = [row('a', '2026-10-01T10:00:00.000Z'), row('b', '2026-10-08T10:00:00.000Z'), row('c', undefined), row('d', '2026-10-09T10:00:00.000Z', false)]
    assert.deepEqual(recentlyUpdated(rows).map((r) => r.o), ['b', 'a'])
    assert.equal(recentlyUpdated(rows, 1).length, 1)
})

test('fetch stage: batch pages, merged index, removed companies dropped, renames redirect', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-fetch-'))
    const cache = path.join(dir, 'cache')
    fs.mkdirSync(cache)
    const source = bundle()
    source.modeldata.dataMap['2025'][BALANCE_VARS.cash] = -0.000178
    Object.assign(source.modeldata.dataMap['2025'], { cr_fiscal_year_end: 20251231, cr_roi_percent_corrected: 0.19 })
    fs.writeFileSync(path.join(cache, '900001.json'), JSON.stringify(source))
    fs.writeFileSync(path.join(dir, 'batch.txt'), '900001\tx\tTestbolaget Norrland AB\t47599\t5569876542\n900404\tx\tSaknas AB\t47599\t5560000001\n')
    fs.writeFileSync(path.join(dir, 'all.txt'), '900001\tx\tTestbolaget Norrland AB\t47599\t5569876542\n')
    const prev = path.join(dir, 'prev.jsonl')
    const old = { o: '5569876542', n: 'Gamla Namnet AB', p: '/foretag/5569876542/gamla-namnet-ab/', rf: [], st: 'active', fr: 'current', ix: false, q: false, syn: false, im: '2026-01-01' }
    const gone = { ...old, o: '5560000019', n: 'Borttaget AB', p: '/foretag/5560000019/borttaget-ab/' }
    fs.writeFileSync(prev, [old, gone].map((x) => JSON.stringify(x)).join('\n') + '\n')
    const env = { ...process.env, BUILD_STATIC_PARAMS_FILE: path.join(dir, 'batch.txt'), BUILD_STATIC_PARAMS_FILE_ALL: path.join(dir, 'all.txt'), SE_INDEX_IN: prev, SE_API_CACHE_DIR: cache, PUBLIC_VALUATUM_API_BASE_URL: '', SECRET_VALUATUM_API_TOKEN: '' }
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch.ts')], { cwd: dir, env, stdio: 'pipe' })
    const read = (f: string) => fs.readFileSync(path.join(dir, 'data', 'build', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const pages = read('pages.jsonl')
    const rows = read('index.jsonl')
    assert.equal(pages.length, 1)
    assert.equal(pages[0].record.periods[0].balance.cash.value, -178, 'the source sign is preserved')
    assert.ok(read('warnings.jsonl')[0].warnings.some((w: string) => w.includes('balance.cash') && w.includes('-178')))
    assert.deepEqual(rows.map((r) => r.o), ['5569876542'], 'company absent from the full list is dropped')
    assert.equal(rows[0].p, '/foretag/5569876542/testbolaget-norrland-ab/')
    assert.deepEqual(rows[0].rf, ['/foretag/5569876542/gamla-namnet-ab/'], 'old slug redirects')
    assert.equal(rows[0].ns, 6_518_822_000, 'newest year in kronor')
    assert.equal(rows[0].roi, 0.19, 'the report ratio is carried into the company index')
    assert.equal(rows[0].fc, undefined, 'an unavailable ratio is omitted')
    assert.equal(read('rejected.jsonl')[0].fid, '900404', 'uncached company without API access is rejected, not fatal')
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'build', 'removed.txt'), 'utf8'), 'foretag/5560000019/\n', 'deploy deletes pages of removed companies')
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch.ts')], { cwd: dir, env: { ...env, SE_AUTO_BATCH: '1' }, stdio: 'pipe' })
    assert.deepEqual(read('index.jsonl').map((r) => r.o), ['5569876542', '5560000019'], 'automatic scoped runs preserve rows outside the current directory list')
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'build', 'removed.txt'), 'utf8'), '', 'automatic runs never request global deletions')
})

test('fetch clears selected eligibility including rejects, preserves untouched flags, and rejects duplicate state', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-fetch-sitemap-'))
    try {
        const cache = path.join(dir, 'cache')
        fs.mkdirSync(cache)
        fs.writeFileSync(path.join(cache, '900001.json'), JSON.stringify(bundle()))
        fs.writeFileSync(path.join(dir, 'batch.txt'), '900001\tx\tTest AB\t1\t5569876542\n900404\tx\tFailed AB\t1\t5591844112\n')
        const row = (o: string, sm = true) => ({ o, n: o, p: `/foretag/${o}/test/`, rf: [], st: 'active', fr: 'current', ix: true, q: true, syn: false, im: '2026-01-01', ...(sm ? { sm: true } : {}) })
        const previous = [row('5569876542'), row('5591844112'), row('5564480282'), row('5565675906', false)]
        const prev = path.join(dir, 'prev.jsonl')
        const env = { ...process.env, BUILD_STATIC_PARAMS_FILE: path.join(dir, 'batch.txt'), BUILD_STATIC_PARAMS_FILE_ALL: '', SE_INDEX_IN: prev, SE_API_CACHE_DIR: cache, PUBLIC_VALUATUM_API_BASE_URL: '', SECRET_VALUATUM_API_TOKEN: '' }
        const run = () => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch.ts')], { cwd: dir, env, stdio: 'pipe' })
        fs.writeFileSync(prev, previous.map((r) => JSON.stringify(r) + '\n').join(''))
        run()
        const rows = fs.readFileSync(path.join(dir, 'data/build/index.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
        assert.deepEqual(rows.filter((r) => r.sm).map((r) => r.o), ['5564480282'])
        fs.appendFileSync(prev, JSON.stringify(previous[0]) + '\n')
        assert.throws(run, /Duplicate company index row/)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('batch selection: modes, orgnr with or without hyphen, fids, group rows, unknown companies', () => {
    const all = [
        '1\ta\tAlfa AB\t62100\t5564480282',
        '2\ta\tAlfa AB\t62100\t5564480282K',
        '3\tb\tBeta AB\t47789\t5565675906',
        '4\tc\tGamma AB\t41000\t5591844112',
    ]
    assert.deepEqual(selectBatch(all, [], 'all', ''), all)
    assert.deepEqual(selectBatch(all, [], 'listed', '556448-0282'), all.slice(0, 2), 'orgnr selects the group row too')
    assert.deepEqual(selectBatch(all, [], 'listed', '5565675906,\n4'), all.slice(2), 'orgnr and fid, any separator')
    assert.deepEqual(selectBatch(all, [all[3]], 'changed', ''), [all[3]])
    assert.deepEqual(selectBatch(all, [all[3]], 'changed', '3'), all.slice(2), 'changed plus listed, directory order')
    assert.deepEqual(selectBatch(all, [], 'listed', '3, 5564480282, 3'), all.slice(0, 3), 'duplicates are removed and directory order is retained')
    assert.throws(() => selectBatch(all, [], 'listed', '5560659475 99'), /5560659475, 99/)
    const saved = all.map((l, i) => `${l}\t${1791500000000 + i}`)
    assert.deepEqual(selectBatch(saved, [saved[3].replace(/\d+$/, '1791599999999')], 'changed', ''), [saved[3]], 'changed rows match by fid even if the save time moved')
    assert.equal(batchMode(' \n'), 'changed', 'empty COMPANIES is the nightly run')
    assert.equal(batchMode(' ALL '), 'all')
    assert.equal(batchMode('556448-0282'), 'listed')
})

test('oversized batches are stopped before the API is read or files are written', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-fetch-limit-'))
    const file = path.join(dir, 'batch.txt')
    fs.writeFileSync(file, '900001\tx\tTest AB\t47599\t5569876542\n'.repeat(10_001))
    const env = { ...process.env, BUILD_STATIC_PARAMS_FILE: file, PUBLIC_VALUATUM_API_BASE_URL: '', SECRET_VALUATUM_API_TOKEN: '' }
    try {
        assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch.ts')], { cwd: dir, env, stdio: 'pipe' }), /maximum is 10000/)
        assert.equal(fs.existsSync(path.join(dir, 'data', 'build')), false)
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
})
