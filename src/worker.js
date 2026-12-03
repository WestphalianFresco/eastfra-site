// The site's one script. Cloudflare runs it only for the addresses listed under
// run_worker_first in wrangler.toml; every real page is a static file and never
// comes through here. It has three jobs:
//   /listening.json   what is playing right now, for the tile on the home page
//   /api/...          the blog's likes, views and comments (src/blog.js)
//   anything else     the honeypot
import { Blog } from './blog.js'

export { Blog } // Cloudflare looks for the blog's store by this name (wrangler.toml)

export default {
  async fetch (request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname === '/listening.json') return listening(url, env, ctx)
    if (url.pathname.startsWith('/api/')) return blog(request, url, env, ctx)
    return trap(request, url, env)
  }
}

// ---------- The blog ----------
// One store holds everything, so every request goes to the same one. The
// numbers beside the lists of posts are the same for everybody and are kept for
// a minute, however many people open the list.
async function blog (request, url, env, ctx) {
  // Deployed without the store (see wrangler.toml): the pages say that comments are not available.
  if (!env.BLOG) return new Response('{"error":"Comments are not set up yet."}', { status: 503, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  const store = env.BLOG.get(env.BLOG.idFromName('blog'))
  if (request.method !== 'GET' || url.pathname !== '/api/counts') {
    // Roughly where the visitor is, for the owner's list of commenters. It is
    // set here on every request, so nobody can send a place of their own, and
    // spelled in plain letters because a header cannot carry every alphabet.
    const from = request.cf || {}
    const asked = new Request(request)
    asked.headers.set('x-place', encodeURIComponent([from.city, from.region, from.country].filter(Boolean).join(', ')))
    return store.fetch(asked)
  }
  const kept = url.origin + '/api/counts' // one saved answer whatever is added after a "?"
  const saved = await caches.default.match(kept)
  if (saved) return saved
  const answer = await store.fetch(new Request(kept))
  const fresh = new Response(answer.body, answer)
  fresh.headers.set('cache-control', 'public, max-age=60')
  if (answer.ok) ctx.waitUntil(caches.default.put(kept, fresh.clone()))
  return fresh
}

// ---------- What is playing ----------
// YouTube Music has no feed of its own. A scrobbler extension in the browser
// reports each play to a Last.fm account, and Last.fm has a public list of that
// account's plays. This asks for the newest one, at most once a minute however
// many people open the page. Until LASTFM_USER (wrangler.toml) and LASTFM_KEY
// (a secret: npx wrangler secret put LASTFM_KEY) are set, the answer is empty
// and the page keeps the piece typed in content/site.mjs.

// Last.fm's answer cut down to what the tile shows. Its text comes from outside
// (track names are whatever the video was called), so it is kept short here and
// the page only ever inserts it as text.
export function heard (feed) {
  const track = [].concat((feed && feed.recenttracks && feed.recenttracks.track) || [])[0]
  if (!track || typeof track.name !== 'string') return {}
  const text = value => (typeof value === 'string' ? value : '').slice(0, 200)
  return { title: text(track.name), artist: text(track.artist && track.artist['#text']), playing: Boolean(track['@attr'] && track['@attr'].nowplaying === 'true') }
}

async function listening (url, env, ctx) {
  const answer = body => new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff' }
  })
  if (!env.LASTFM_USER || !env.LASTFM_KEY) return answer({})
  const kept = url.origin + '/listening.json' // one saved answer whatever is added after a "?"
  const saved = await caches.default.match(kept)
  if (saved) return saved
  let song = {}
  try {
    const ask = new URLSearchParams({ method: 'user.getrecenttracks', user: env.LASTFM_USER, api_key: env.LASTFM_KEY, limit: '1', format: 'json' })
    const reply = await fetch('https://ws.audioscrobbler.com/2.0/?' + ask, { signal: AbortSignal.timeout(4000) })
    if (reply.ok) song = heard(await reply.json())
  } catch { /* Last.fm slow or down: an empty answer, and the page keeps its own words */ }
  const fresh = answer(song)
  ctx.waitUntil(caches.default.put(kept, fresh.clone()))
  return fresh
}

// ---------- The honeypot ----------
// The bait addresses are the places scanners try on every site, looking for
// secrets and login pages (/.env, /.git/config, /wp-login.php and so on).
// Nothing on the site links to them, so whoever asks is probing. Each visit is
// written to Workers Logs (Cloudflare dashboard > Workers & Pages >
// eastfra-site > Logs, kept three days on the free plan), then answered with a
// made-up settings file or the ordinary "not found" page.

// Made-up secrets, new on every visit: none sits in this public repository and
// none works anywhere.
const mixed = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const made = (length, letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') =>
  [...crypto.getRandomValues(new Uint8Array(length))].map(byte => letters[byte % letters.length]).join('')

const settings = () => `APP_NAME=eastfra
APP_ENV=production
APP_DEBUG=false
APP_KEY=base64:${made(43, mixed)}=
DB_CONNECTION=mysql
DB_HOST=10.4.0.12
DB_PORT=3306
DB_DATABASE=eastfra_prod
DB_USERNAME=app
DB_PASSWORD=${made(20)}
AWS_ACCESS_KEY_ID=AKIA${made(16)}
AWS_SECRET_ACCESS_KEY=${made(40, mixed)}
AWS_DEFAULT_REGION=us-east-1
`

async function trap (request, url, env) {
  const from = request.cf || {}
  // One line per visit. Only what identifies the visit: no request body, no query string.
  console.log(JSON.stringify({
    trap: url.pathname.slice(0, 200),
    method: request.method,
    ip: request.headers.get('cf-connecting-ip'),
    country: from.country,
    network: from.asOrganization,
    agent: (request.headers.get('user-agent') || '').slice(0, 200)
  }))
  if (/\/\.env/.test(url.pathname)) {
    return new Response(settings(), {
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' }
    })
  }
  return env.ASSETS.fetch(request) // no such file, so this is the site's ordinary 404 page
}
