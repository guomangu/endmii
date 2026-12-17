export const base = 'http://127.0.0.1:1420/portable/'
export const origin = 'https://demo.s3.eu-west-4.example.invalid'
export const objects = new Map()
export const unexpected = []

// Only the subset of S3 used by the direct connection. No credentials or external I/O.
export function storage(route) { return bucket(route,origin,objects) }
export async function bucket(route,origin,objects) {
  const request = route.request()
  const url = new URL(request.url())
  if (request.url().startsWith(base) && request.method() === 'GET') return route.continue()
  if (url.origin !== origin || !['GET','PUT'].includes(request.method())) {
    unexpected.push(request.method())
    return route.abort()
  }
  const reply = (status, body = '') => route.fulfill({status, body, headers:{'access-control-allow-origin':'*'}})
  const prefix = url.searchParams.get('prefix')
  if (prefix !== null) {
    const keys = [...objects.keys()].filter(key => key.startsWith(prefix))
    return reply(200, '<ListBucketResult><Prefix>'+prefix+'</Prefix><IsTruncated>false</IsTruncated>'+
      '<KeyCount>'+keys.length+'</KeyCount>'+keys.map(key => '<Contents><Key>'+key+'</Key><Size>'+objects.get(key).length+'</Size></Contents>').join('')+
      '</ListBucketResult>')
  }
  const key = url.pathname.slice(1)
  if (request.method() === 'PUT') {
    if (objects.has(key)) return reply(412)
    objects.set(key, request.postDataBuffer())
    return reply(200)
  }
  return objects.has(key) ? reply(200, objects.get(key)) : reply(404)
}
