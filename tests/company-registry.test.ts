import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readCompanyRegistry, verifiedRegistryStatus, type CompanyRegistry } from '../src/lib/company-registry.ts'
import type { CompanyRecord } from '../src/lib/contract/types.ts'

const source = { source: 'valuatum-rest' as const, retrievedAt: '2026-12-18' }
const existing = (code: CompanyRecord['status']['code'], since?: string): CompanyRecord['status'] => ({ code, since, source })
const org = '5563686749'
const snapshot = (): CompanyRegistry => ({ schemaVersion: 1, registryDate: '2026-12-14', retrievedAt: '2026-12-18', sha256: 'a'.repeat(64), entries: { [org]: { code: 'bankruptcy', since: '2026-12-01' } } })

test('current API retrieval cannot conceal a registry-confirmed bankruptcy', () => {
    const r = snapshot()
    const result = verifiedRegistryStatus(r, org, existing('active'))
    assert.equal(result.code, 'bankruptcy')
    assert.equal(result.since, '2026-12-01')
    assert.equal(result.source.source, 'bolagsverket-foretagsinformation')
    assert.equal(result.source.registeredAt, '2026-12-14')
    assert.match(result.source.documentId!, /sha256:a{64}$/)
    assert.equal(existing('active').code, 'active')
})

test('a removed proceeding is unknown and never silently reactivates the company', () => {
    for (const code of ['registered', 'other'] as const) {
        const r = snapshot(); r.entries[org] = { code }
        for (const previous of ['bankruptcy', 'liquidation', 'deregistered', 'reconstruction', 'unknown'] as const) {
            const out = verifiedRegistryStatus(r, org, existing(previous, '2026-10-01'))
            assert.equal(out.code, 'unknown')
            assert.equal(out.since, undefined)
        }
        assert.equal(verifiedRegistryStatus(r, org, existing('active')).code, 'active')
    }
})

test('newer explicit events and newer verified registries are retained', () => {
    const r = snapshot()
    for (const state of [existing('deregistered', '2026-12-16'), { ...existing('active'), source: { source: 'bolagsverket-foretagsinformation' as const, retrievedAt: '2026-12-18', registeredAt: '2026-12-17' } }])
        assert.strictEqual(verifiedRegistryStatus(r, org, state), state)
    assert.throws(() => verifiedRegistryStatus(r, '5599999999', existing('active')), /not in verified/)
})

test('only recent dated complete snapshots are accepted', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'se-registry-'))
    const file = path.join(tmp, 'registry.json')
    try {
        fs.writeFileSync(file, JSON.stringify(snapshot()))
        assert.equal(readCompanyRegistry(file, '2026-12-18').entries[org].code, 'bankruptcy')
        for (const r of [{ ...snapshot(), registryDate: '2026-11-01' }, { ...snapshot(), retrievedAt: '2026-12-19' }, { ...snapshot(), entries: {} }, { ...snapshot(), entries: { [org]: { code: 'bankruptcy' } } }, { ...snapshot(), entries: { [org]: { code: 'bankruptcy', since: '2026-12-15' } } }]) {
            fs.writeFileSync(file, JSON.stringify(r))
            assert.throws(() => readCompanyRegistry(file, '2026-12-18'))
        }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})
import { execFileSync } from 'node:child_process'

test('registry build updates status before publishing and preserves untouched index rows', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'se-registry-fetch-'))
    const root = path.join(import.meta.dirname, '..')
    try {
        fs.mkdirSync(path.join(tmp, 'cache'))
        fs.writeFileSync(path.join(tmp, 'cache/900001.json'), fs.readFileSync(path.join(root, 'tests/fixtures-api-bundle.json')))
        fs.writeFileSync(path.join(tmp, 'batch.tsv'), '900001\tx\tTest AB\t1\t5569876542\n')
        const row = (o: string) => ({ o, n: o, p: `/foretag/${o}/test/`, rf: [], st: 'active', fr: 'current', ix: true, q: true, syn: false, im: '2026-01-01', sm: true })
        fs.writeFileSync(path.join(tmp, 'prior.jsonl'), [row('5569876542'), row('5563686749')].map(r => JSON.stringify(r)+'\n').join(''))
        const registry = snapshot()
        registry.entries['5569876542'] = { code: 'bankruptcy', since: '2026-12-01' }
        fs.writeFileSync(path.join(tmp, 'registry.json'), JSON.stringify(registry))
        const env = { ...process.env, SE_AS_OF: '2026-12-18', BUILD_STATIC_PARAMS_FILE: path.join(tmp, 'batch.tsv'), BUILD_STATIC_PARAMS_FILE_ALL: '', SE_INDEX_IN: path.join(tmp, 'prior.jsonl'), SE_API_CACHE_DIR: path.join(tmp, 'cache'), SE_API_REFRESH: '', SE_COMPANY_REGISTRY: path.join(tmp, 'registry.json'), PUBLIC_VALUATUM_API_BASE_URL: '', SECRET_VALUATUM_API_TOKEN: '' }
        const run = () => execFileSync(process.execPath, [path.join(root, 'scripts/fetch.ts')], { cwd: tmp, env, stdio: 'pipe' })
        run()
        const read = (file: string) => fs.readFileSync(path.join(tmp, 'data/build', file), 'utf8').trim().split('\n').map(l => JSON.parse(l))
        const pages = read('pages.jsonl'), rows = read('index.jsonl')
        assert.equal(pages[0].record.status.code, 'bankruptcy')
        assert.equal(pages[0].record.status.source.source, 'bolagsverket-foretagsinformation')
        assert.equal(rows.find(r => r.o === '5569876542').st, 'bankruptcy')
        assert.equal(rows.find(r => r.o === '5563686749').st, 'active')
        assert.equal(rows.find(r => r.o === '5563686749').sm, true)
        delete registry.entries['5569876542']
        fs.writeFileSync(path.join(tmp, 'registry.json'), JSON.stringify(registry))
        assert.throws(run, /rejected companies/)
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})
