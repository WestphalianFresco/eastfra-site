// Run with: node test/worker.test.mjs
import assert from 'node:assert/strict'
import worker from '../src/worker.js'

const env = { ASSETS: { fetch: () => new Response('asset') } }
const go = url => worker.fetch(new Request(url), env)

for (const [from, to] of [
  ['http://eastfra.com/', 'https://eastfra.com/'],
  ['https://www.eastfra.com/', 'https://eastfra.com/'],
  ['http://www.eastfra.com/a/b?x=1', 'https://eastfra.com/a/b?x=1'],
]) {
  const res = await go(from)
  assert.equal(res.status, 301, from)
  assert.equal(res.headers.get('location'), to, from)
}

// The real address and local development are served, not redirected.
for (const url of ['https://eastfra.com/', 'https://eastfra.com/img/x.webp', 'http://127.0.0.1:8787/']) {
  const res = await go(url)
  assert.equal(await res.text(), 'asset', url)
}
console.log('worker redirects: ok')
