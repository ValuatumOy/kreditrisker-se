import fs from 'node:fs'
import path from 'node:path'
import { SITE } from '../src/config/site.ts'
import { readJsonl, writeJsonl } from '../src/lib/jsonl.ts'
import type { IndexRow } from '../src/lib/publish.ts'
import { eligibleReportPeer } from '../src/lib/reportPeers.ts'
import { fetchReportPeerModels, REPORT_PEER_REQUEST_SIZE } from '../src/lib/valuatum/api.ts'
import { assertBatchSize } from '../src/lib/valuatum/batch-limit.ts'
import { readParams } from '../src/lib/valuatum/params.ts'
import { reportPeerValues } from '../src/lib/valuatum/report-peer-values.ts'

const [indexFile, paramsFile, outputFile] = process.argv.slice(2)
if (!indexFile || !paramsFile || !outputFile || fs.existsSync(outputFile))
    throw new Error('Usage: backfill-report-peers.ts <index.jsonl> <batch.tsv> <new-index.jsonl>')

const params = readParams(paramsFile)
assertBatchSize(params.length)
const rows = readJsonl<IndexRow>(indexFile)
const byOrgnr = new Map(rows.map(row => [row.o, row]))
if (!rows.length || byOrgnr.size !== rows.length) throw new Error('Index must contain distinct company rows')

const targets = params.flatMap(param => {
    const row = param.orgnr && byOrgnr.get(param.orgnr)
    if (!row || typeof row.rv !== 'string' || row.rv !== param.updatedAt) return []
    const peer = eligibleReportPeer(row, SITE.asOf)
    if (!peer || param.sni?.replace('.', '') !== peer.sni.code) return []
    return [{ fid: Number(param.fid), row, period: peer.period }]
})
if (!targets.length || new Set(targets.map(target => target.fid)).size !== targets.length
    || new Set(targets.map(target => target.row.o)).size !== targets.length)
    throw new Error('Select distinct models from a directory export matching the rendered index revisions')

const coverage = { fc: 0, roi: 0, ri: 0 }
let updated = 0
for (let offset = 0; offset < targets.length; offset += REPORT_PEER_REQUEST_SIZE) {
    const batch = targets.slice(offset, offset + REPORT_PEER_REQUEST_SIZE)
    const models = await fetchReportPeerModels(batch.map(target => target.fid))
    for (const { fid, row, period } of batch) {
        const model = models[String(fid)]
        if (!model) continue
        if (model.followedModelId !== fid || model.companyCode.replaceAll('-', '') !== row.o)
            throw new Error('Returned model does not match the selected company')
        const matches = Object.values(model.dataMap).map(annual => reportPeerValues(annual, period))
            .filter(values => Object.keys(values).length)
        if (matches.length !== 1) continue
        Object.assign(row, matches[0])
        for (const field of Object.keys(coverage) as (keyof typeof coverage)[]) {
            if (matches[0][field] !== undefined) coverage[field]++
        }
        updated++
    }
}
if (!updated) throw new Error('No matching report ratios were returned')

const directory = fs.mkdtempSync(path.join(path.dirname(path.resolve(outputFile)), '.report-peer-backfill-'))
const pendingFile = path.join(directory, 'index.jsonl')
try {
    writeJsonl(pendingFile, rows)
    fs.linkSync(pendingFile, outputFile)
} finally {
    if (fs.existsSync(pendingFile)) fs.unlinkSync(pendingFile)
    fs.rmdirSync(directory)
}
console.log(JSON.stringify({ requested: params.length, matchedRevisions: targets.length, updated, coverage }))
