// The CloudFront Functions deployed by aws-infra, run as written.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { siteRequestCode, siteResponseCode } from '../aws-infra/lib/functions.ts'

const load = (code: string) => new Function(`${code}; return handler`)() as (e: unknown) => any
const req = (uri: string, query: Record<string, string> = {}, host = 'www.kreditrisker.se') => ({
    request: { uri, headers: { host: { value: host } }, querystring: Object.fromEntries(Object.entries(query).map(([k, v]) => [k, { value: v }])) },
})

test('company number redirects once to the same company profile after the origin response', () => {
    const request = load(siteRequestCode('kreditrisker.se'))
    const response = load(siteResponseCode())
    const canonical = '/foretag/5569089989/lmr-entreprenad-ab/'
    for (const uri of ['/foretag/5569089989', '/foretag/5569089989/', '/foretag/5569089989/index.html']) {
        const incoming = req(uri, { utm_source: 'two%20words' })
        const rewritten = request(incoming)
        assert.equal(rewritten.uri, '/foretag/5569089989/index.html')
        const result = response({
            request: rewritten,
            response: { statusCode: 200, headers: { 'x-amz-website-redirect-location': { value: canonical } } },
        })
        assert.equal(result.statusCode, 301)
        assert.equal(result.headers.location.value, canonical + '?utm_source=two%20words')
    }
})

test('historical company names redirect only within the same company, preserving query parameters', () => {
    const response = load(siteResponseCode())
    const target = '/foretag/5569089989/lmr-entreprenad-ab/'
    const origin = { statusCode: 200, headers: { 'x-amz-website-redirect-location': { value: target } } }
    for (const uri of ['/foretag/5569089989/old-ab/', '/foretag/5569089989/old-ab/index.html']) {
        const result = response({ ...req(uri, { ref: 'company' }), response: structuredClone(origin) })
        assert.equal(result.statusCode, 301)
        assert.equal(result.headers.location.value, target + '?ref=company')
    }
    for (const uri of [target, target + 'index.html', '/foretag/5569089989/old/foo/', '/foretag/5594446980/old-ab/']) {
        assert.equal(response({ ...req(uri), response: structuredClone(origin) }).statusCode, 200)
    }
})

test('legacy aliases, invalid redirect metadata and other pages keep their origin response', () => {
    const response = load(siteResponseCode())
    const alias = '/foretag/5569089989/index.html'
    const canonical = '/foretag/5569089989/lmr-entreprenad-ab/'
    for (const { uri, statusCode, target } of [
        { uri: alias, statusCode: 200 },
        { uri: alias, statusCode: 200, target: '/foretag/5594446980/eventpartner-global-ab/' },
        { uri: alias, statusCode: 200, target: '//example.com/' },
        { uri: alias, statusCode: 200, target: '/foretag/5569089989/../' },
        { uri: alias, statusCode: 404, target: canonical },
        { uri: canonical + 'index.html', statusCode: 200, target: canonical },
    ]) {
        const origin = { statusCode, headers: target ? { 'x-amz-website-redirect-location': { value: target } } : {} }
        assert.equal(response({ ...req(uri), response: structuredClone(origin) }).statusCode, statusCode)
    }
})

test('site request: index rewrite, trailing slash, apex redirect', () => {
    const h = load(siteRequestCode('kreditrisker.se'))
    assert.equal(h(req('/foretag/5569876542/testbolaget-ab/')).uri, '/foretag/5569876542/testbolaget-ab/index.html')
    assert.equal(h(req('/')).uri, '/index.html')
    assert.equal(h(req('/sitemap-index.xml')).uri, '/sitemap-index.xml')
    const slash = h(req('/kommuner', { q: 'x' }))
    assert.equal(slash.statusCode, 301)
    assert.equal(slash.headers.location.value, '/kommuner/?q=x')
    const apex = h(req('/metod/', {}, 'kreditrisker.se'))
    assert.equal(apex.headers.location.value, 'https://www.kreditrisker.se/metod/')
    assert.equal(h(req('/analytics-frame/', {}, 'kreditrisker.se')).uri, '/analytics-frame/index.html')
    assert.equal(h(req('/analytics-frame/index.html', {}, 'kreditrisker.se')).uri, '/analytics-frame/index.html')
    assert.equal(h(req('/analytics-frame/other/', {}, 'kreditrisker.se')).headers.location.value, 'https://www.kreditrisker.se/analytics-frame/other/')
})
