import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mapBundle } from '../src/lib/valuatum/map.ts'
import { companyContentRevision } from '../src/lib/content-revision.ts'
import { publishCompany } from '../src/lib/publish.ts'

const ROOT = path.join(import.meta.dirname, '..')

test('company content revision ignores import bookkeeping but changes with financial content', () => {
    const mapped = mapBundle(JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures-api-bundle.json'), 'utf8')), { batchId: 'original', importedAt: '2026-11-18T00:00:00Z' })
    assert.ok(mapped.ok)
    const company = publishCompany(mapped.record, undefined, '2026-11-18')
    const revision = companyContentRevision(company)

    const reimported = structuredClone(company)
    reimported.record.provenance.batchId = 'retry'
    reimported.record.provenance.importedAt = '2026-12-01T00:00:00Z'
    reimported.record.periods[0].source.retrievedAt = '2026-12-01'
    assert.equal(companyContentRevision(reimported), revision)

    const pilot = 'Nettoomsättningen ökade. Medianen i branschen var 2 Mkr.'
    assert.notEqual(companyContentRevision(company, pilot), revision)
    assert.equal(companyContentRevision(company, pilot), companyContentRevision(reimported, pilot))

    const changed = structuredClone(company)
    const income = changed.record.periods[0].income
    const netSales = income.netSales
    assert.ok(netSales.status === 'reported')
    income.netSales = { ...netSales, value: netSales.value + 1 }
    assert.notEqual(companyContentRevision(changed), revision)
})
