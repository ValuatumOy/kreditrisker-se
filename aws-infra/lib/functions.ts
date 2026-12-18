// CloudFront Function sources (cloudfront-js-2.0). Plain JS strings so the
// tests in ../test can run the exact code that is deployed.

const qs = `
function qs(q) {
    var parts = []
    for (var k in q) {
        var v = q[k]
        if (v.multiValue) for (var i = 0; i < v.multiValue.length; i++) parts.push(k + '=' + v.multiValue[i].value)
        else parts.push(k + '=' + v.value)
    }
    return parts.length ? '?' + parts.join('&') : ''
}
function redirect(location) {
    return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: location }, 'cache-control': { value: 'max-age=3600' } } }
}
`

const shortCompanyPath = String.raw`/^\/foretag\/([0-9]{10})(?:\/(?:index\.html)?)?$/`

/** apex -> www; /a/b/ -> /a/b/index.html; /a/b -> /a/b/ (the site uses trailing slashes). */
export function siteRequestCode(domain?: string): string {
    return `${qs}
function handler(event) {
    var r = event.request
    var host = r.headers.host ? r.headers.host.value : ''
    if (${JSON.stringify(domain ?? '')} && host === ${JSON.stringify(domain ?? '')} && r.uri !== '/analytics-frame/' && r.uri !== '/analytics-frame/index.html') return redirect('https://www.' + host + r.uri + qs(r.querystring))
    var company = ${shortCompanyPath}.exec(r.uri)
    if (company) {
        r.uri = '/foretag/' + company[1] + '/index.html'
        return r
    }
    var last = r.uri.split('/').pop()
    if (r.uri.endsWith('/')) r.uri += 'index.html'
    else if (last.indexOf('.') === -1) return redirect(r.uri + '/' + qs(r.querystring))
    return r
}`
}

export function siteResponseCode(): string {
    return `${qs}
function handler(event) {
    var response = event.response
    var target = response.headers['x-amz-website-redirect-location']
    if (response.statusCode !== 200 || !target) return response
    var company = /^\\/foretag\\/([0-9]{10})(?:\\/([a-z0-9]+(?:-[a-z0-9]+)*))?(?:\\/(?:index\\.html)?)?$/.exec(event.request.uri)
    var profile = /^\\/foretag\\/([0-9]{10})\\/([a-z0-9]+(?:-[a-z0-9]+)*)\\/$/.exec(target.value)
    if (!company || !profile || profile[1] !== company[1] || profile[2] === company[2]) return response
    response.statusCode = 301
    response.statusDescription = 'Moved Permanently'
    response.headers.location = { value: target.value + qs(event.request.querystring) }
    response.headers['cache-control'] = { value: 'max-age=3600' }
    delete response.headers['x-amz-website-redirect-location']
    return response
}`
}
