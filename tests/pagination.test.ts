import assert from 'node:assert/strict'
import test from 'node:test'
import { paginationLinks, pagePath } from '../src/lib/pagination.ts'

test('every page is reachable within two navigation links from page one', () => {
    for (const pages of [1, 2, 9, 10, 11, 51, 226, 293]) {
        const first = paginationLinks(1, pages)
        const reached = new Set(first.numbers)
        for (const group of first.groups) {
            assert.ok(group.start >= 1 && group.end <= pages)
            for (const n of paginationLinks(group.start, pages).numbers) reached.add(n)
        }
        assert.deepEqual([...reached], Array.from({ length: pages }, (_, i) => i + 1))
    }
    assert.equal(pagePath('/kommuner/stockholm/', 1), '/kommuner/stockholm/')
    assert.equal(pagePath('/kommuner/stockholm/', 52), '/kommuner/stockholm/52/')
})

test('the current group stays selected and does not create nonexistent pages', () => {
    const nav = paginationLinks(293, 293)
    assert.deepEqual(nav.numbers, [291, 292, 293])
    assert.deepEqual(nav.groups.filter((g) => g.current), [{ start: 291, end: 293, current: true }])
    assert.equal(new Set(nav.groups.map(g => g.start)).size, nav.groups.length)
})
