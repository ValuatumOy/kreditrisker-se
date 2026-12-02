import type { APIRoute } from 'astro'
import { SITE } from '../../config/site.ts'
import { reportPeers } from '../../lib/reportPeers.ts'
import { getSite } from '../../lib/store.ts'

export function getStaticPaths() {
    return reportPeers(getSite().rows, SITE.asOf).map(benchmark => ({
        params: { sni: benchmark.sni },
        props: { benchmark },
    }))
}

export const GET: APIRoute = ({ props }) => Response.json(props.benchmark)
