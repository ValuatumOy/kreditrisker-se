import { createReadStream, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { PublishedCompany } from '../src/lib/contract/types.ts'
import { mapLimit } from '../src/lib/valuatum/api.ts'

const bucket = process.env.BUILD_BUCKET
if (!bucket) throw new Error('BUILD_BUCKET is not set')

const aliases = new Map<string, string>()
const pages = createInterface({ input: createReadStream('data/build/pages.jsonl'), crlfDelay: Infinity })
for await (const line of pages) {
    if (!line.trim()) continue
    const { record, path, redirectsFrom } = JSON.parse(line) as PublishedCompany
    const match = /^\/foretag\/([0-9]{10})\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.exec(path)
    if (!match || match[1] !== record.orgnr) throw new Error(`Invalid company profile path: ${path}`)
    const key = `foretag/${record.orgnr}/index.html`
    if (!existsSync(`dist/${key}`) || !existsSync(`dist${path}index.html`)) {
        throw new Error(`Missing HTML for company redirect to ${path}`)
    }
    if (aliases.has(key) && aliases.get(key) !== path) throw new Error(`Conflicting company redirect for ${key}`)
    aliases.set(key, path)
    for (const old of redirectsFrom) {
        if (old === path || !/^\/foretag\/\d{10}\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(old) || old.split('/')[2] !== record.orgnr)
            throw new Error(`Invalid historical path for ${record.orgnr}`)
        const alias = old.slice(1) + 'index.html'
        if (!existsSync(`dist/${alias}`) || (aliases.has(alias) && aliases.get(alias) !== path))
            throw new Error(`Missing or conflicting company redirect for ${old}`)
        aliases.set(alias, path)
    }
}

const s3 = new S3Client({})
await mapLimit([...aliases], 16, async ([key, target]) => {
    await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: await readFile(`dist/${key}`),
        ContentType: 'text/html',
        WebsiteRedirectLocation: target,
    }))
})
console.log(`Published ${aliases.size} company redirects`)
