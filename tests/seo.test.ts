import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SITE } from '../src/config/site.ts'
import { publishCompany } from '../src/lib/publish.ts'
import { companyJsonLd, companyTitle, crumbsJsonLd, providerJsonLd, serializeJsonLd } from '../src/lib/seo.ts'
import { AS_OF, batch1 } from './helpers.ts'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

test('company markup identifies the directory page without inventing a website or founding date', () => {
    const company = publishCompany(batch1()[0], undefined, AS_OF)
    const data = companyJsonLd(company)
    const profile = SITE.origin + company.path

    assert.equal(data['@type'], 'Organization')
    assert.equal(data.name, company.record.name)
    assert.equal(data.identifier.value, company.record.orgnr)
    assert.equal(data['@id'], `${profile}#company`)
    assert.equal(data.mainEntityOfPage, profile)
    assert.equal('url' in data, false)
    assert.equal('foundingDate' in data, false)
    assert.equal('address' in data, false)
})

test('provider markup uses the provider details shown on the about page', () => {
    const data = providerJsonLd()
    assert.equal(data.name, SITE.provider.name)
    assert.equal(data.url, SITE.provider.url)
    assert.equal(data.logo, SITE.origin + SITE.provider.logoPath)
    const logo = readFileSync(new URL('../public' + SITE.provider.logoPath, import.meta.url))
    assert.equal(logo.toString('hex', 0, 8), '89504e470d0a1a0a')
    assert.ok(logo.readUInt32BE(16) >= 112)
    assert.ok(logo.readUInt32BE(20) >= 112)
    assert.equal(data.identifier.value, SITE.provider.businessId)
    assert.equal(data.taxID, SITE.provider.businessId)
    assert.equal(data.telephone, SITE.provider.phone)
    assert.equal(data.email, SITE.provider.email)
    assert.deepEqual(data.address, { '@type': 'PostalAddress', ...SITE.provider.postalAddress })
    assert.equal(`${data.address.streetAddress}, ${data.address.postalCode} ${data.address.addressLocality}, ${SITE.provider.country}`, SITE.provider.address)
})

test('breadcrumb markup includes absolute links to its visible ancestors', () => {
    const data = crumbsJsonLd([{ href: '/branscher/', label: 'Branscher' }, { label: 'Företag' }])
    assert.equal(data.itemListElement[0].item, `${SITE.origin}/`)
    assert.equal(data.itemListElement[1].item, `${SITE.origin}/branscher/`)
    assert.equal(data.itemListElement[2].name, 'Företag')
})

test('JSON-LD cannot close its script element through company names', () => {
    const original = { name: '</script><script>alert(1)</script>', note: 'Å & Ä' }
    const serialized = serializeJsonLd(original)
    assert.doesNotMatch(serialized, /<\/script/i)
    assert.deepEqual(JSON.parse(serialized), original)
})

test('master indexing switch, preview and synthetic data always retain their veto', () => {
    const code = `import { isIndexable } from './src/lib/seo.ts'; console.log(JSON.stringify([isIndexable(false, false), isIndexable(false, true), isIndexable(true, false)]))`
    for (const [indexing, preview, expected] of [['0', '0', false], ['1', '1', false], ['1', '0', true]] as const) {
        const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), env: { ...process.env, SE_INDEXING: indexing, SE_PREVIEW: preview }, encoding: 'utf8' })
        assert.equal(result.status, 0, result.stderr)
        assert.deepEqual(JSON.parse(result.stdout), [expected, false, false])
    }
})

test('profile title leads with name and number, names an ongoing procedure, and promises no statements it lacks', () => {
    const record = batch1()[0]
    const company = publishCompany(record, undefined, AS_OF)
    const id = `${record.name} (${record.orgnr.slice(0, 6)}-${record.orgnr.slice(6)})`
    assert.equal(companyTitle(company), `${id} – omsättning, bokslut och nyckeltal`)
    const bankrupt = publishCompany({ ...record, status: { ...record.status, code: 'bankruptcy' } }, undefined, AS_OF)
    assert.equal(companyTitle(bankrupt), `${id} – konkurs, omsättning, bokslut och nyckeltal`)
    assert.equal(companyTitle(publishCompany({ ...record, periods: [] }, undefined, AS_OF)), `${id} – företagsuppgifter`)
    const noSales = structuredClone(record)
    noSales.periods[0].income.netSales = { status: 'missing', reason: 'not_in_source' }
    assert.equal(companyTitle(publishCompany(noSales, undefined, AS_OF)), `${id} – bokslut och nyckeltal`)
})
