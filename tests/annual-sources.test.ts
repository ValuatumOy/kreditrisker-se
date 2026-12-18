import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachPublicSources } from '../src/lib/annual-sources.ts'
import type { CompanyRecord } from '../src/lib/contract/types.ts'
import sources from '../src/data/annual-sources.json' with { type: 'json' }

test('public documents match both endpoints and never overwrite a supplied office', () => {
    for (const [orgnr, ref] of Object.entries(sources)) {
        const row = { orgnr, periods: [{ start: ref.start, end: ref.end }] } as unknown as CompanyRecord
        attachPublicSources(row)
        assert.equal(row.annualDocument?.id, ref.document)
        assert.match(ref.document, /^[0-9a-f-]{36}$/)
        if ('municipality' in ref) assert.equal(row.municipality?.code, ref.municipality)
        if ('formerOffice' in ref) {
            row.municipality = { code: ref.formerOffice, name: 'Äldre säte' }
            attachPublicSources(row)
            assert.equal(row.municipality?.code, ref.municipality)
            row.municipality = { code: ref.formerOffice, name: 'Äldre säte' }
            row.periods.unshift({ ...row.periods[0], end: '2027-01-31' })
            attachPublicSources(row)
            assert.equal(row.municipality.code, ref.formerOffice)
            row.periods.shift()
        }
        delete row.annualDocument
        row.periods[0].inferredDates = true
        row.municipality = { code: '0180', name: 'Stockholm' }
        attachPublicSources(row)
        assert.equal(row.annualDocument, undefined)
        assert.equal(row.municipality.code, '0180')
        delete row.periods[0].inferredDates
        row.periods[0].start = '2000-01-01'
        attachPublicSources(row)
        assert.equal(row.annualDocument, undefined)
    }
})
