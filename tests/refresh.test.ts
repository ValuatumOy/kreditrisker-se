import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refreshBatch, PROFILE_REVISION } from '../src/lib/valuatum/params.ts'

test('prioritize register corrections, revised accounts and verified profiles without publishing new companies', () => {
    const params = ['1', '2', '3', '4', '5', '6'].map(fid => ({ fid, name: fid, orgnr: fid, updatedAt: '2026-12-15' }))
    const rows = [
        { o: '1', rv: '2026-12-15', tpl: PROFILE_REVISION },
        { o: '2', rv: '2026-12-14', tpl: PROFILE_REVISION },
        { o: '3', sm: true as const },
        { o: '4' },
        { o: '5', rv: '2026-12-15', tpl: PROFILE_REVISION },
    ]
    assert.deepEqual(refreshBatch(params, rows, ['5', '5']).map(p => p.fid), ['5', '2', '3', '4'])
    assert.deepEqual(refreshBatch(params, rows, ['1'], 2).map(p => p.fid), ['1', '2'])
    assert.throws(() => refreshBatch(params, rows, ['6']), /missing from directory/)
    assert.deepEqual(refreshBatch(params, rows.slice(0, 1), []), [])
})
