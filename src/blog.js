// The blog's memory: how often each post was opened, who liked it, and its
// comments. It lives in one Durable Object, which is a small always-there
// server with its own SQLite file. worker.js sends every /api/ address here.
//
//   POST /api/open      a post was opened: count the view, answer with its numbers and comments
//   POST /api/like      like a post, or take the like back
//   POST /api/comment   leave a comment; it is kept unseen until approved
//   POST /api/forget    a visitor declined after accepting: drop what was kept about them
//   GET  /api/counts    views, likes and comments of every post, for the lists
//   POST /api/admin     list, approve, delete and answer comments. Needs the key
//                       BLOG_ADMIN_KEY (a secret: npx wrangler secret put
//                       BLOG_ADMIN_KEY). The editor on the Mac (write.mjs) is the
//                       only thing that knows it. With no key set, nobody is let in.
//
// Nothing here trusts what it is sent: names and comments are cut to length and
// kept as plain text (the page shows them as text, never as HTML), every
// visitor is limited in how much they can send, and a visitor's network address
// is only ever kept scrambled.
//
// A visitor who accepted the cookie banner (the page then sends consent: true)
// is remembered under a number: when they came, roughly where from, with what
// browser, which posts they opened and liked. Only the owner's list shows it.
// Without that yes, a comment is stored with its name and words and no more.

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// Each step runs on its own: the Durable Object takes several in one go, a
// plain SQLite (the tests use one) takes one at a time.
const tables = [
  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, post TEXT NOT NULL, parent INTEGER,
    name TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL,
    ok INTEGER NOT NULL DEFAULT 0, mine INTEGER NOT NULL DEFAULT 0, who TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS posts (post TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS likes (post TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY (post, visitor))',
  'CREATE TABLE IF NOT EXISTS hits (who TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS visitors (
    n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, first INTEGER NOT NULL, last INTEGER NOT NULL,
    place TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS opens (visitor TEXT NOT NULL, post TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 1, last INTEGER NOT NULL, PRIMARY KEY (visitor, post))',
]

// Columns the comments table got after the first comments were stored. SQLite
// cannot "add if missing": on a store that has them, adding fails and is passed over.
const added = [
  "ALTER TABLE comments ADD COLUMN visitor TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE comments ADD COLUMN email TEXT NOT NULL DEFAULT ''",
]

export class Blog {
  constructor (state, env) {
    this.sql = state.storage.sql
    this.env = env
    setup(this.sql)
  }

  fetch (request) { return handle(request, this.sql, this.env) }
}

export function setup (sql) {
  for (const table of tables) sql.exec(table)
  for (const column of added) {
    try { sql.exec(column) } catch (error) { if (!/duplicate column/i.test(error.message)) throw error }
  }
  // Comments approved before December 2026 still carried the scrambled address (see admin).
  sql.exec("UPDATE comments SET who = '' WHERE ok = 1 AND who != ''")
}

// What was kept under a remembered visitor's id goes. Their comments and likes stay, tied to nobody.
function forget (sql, id) {
  sql.exec('DELETE FROM visitors WHERE id = ?', id)
  sql.exec('DELETE FROM opens WHERE visitor = ?', id)
  sql.exec("UPDATE comments SET visitor = '' WHERE visitor = ?", id)
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
})
const rows = (sql, query, ...values) => sql.exec(query, ...values).toArray()

// Text from outside: no control characters (line breaks stay), no more than
// two line breaks in a row, cut to length.
const clean = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
  : ''

const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
const digest = async text => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))

// An IPv6 line (a home, a cheap server) comes with billions of addresses that
// share their first half, so for IPv6 only that half counts as one visitor.
// Otherwise one person could hop addresses past every limit below.
const networkOf = ip => {
  if (!ip.includes(':') || ip.includes('.')) return ip
  const [head, tail] = ip.split('::').map(part => (part ? part.split(':') : []))
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':') + '::/64'
}

// The visitor's network, scrambled with a random value that never leaves this
// store. It is only used to limit how much one visitor can send.
async function whoIs (request, sql) {
  let [salt] = rows(sql, "SELECT value FROM meta WHERE key = 'salt'")
  if (!salt) {
    salt = { value: hex(crypto.getRandomValues(new Uint8Array(16))) }
    sql.exec("INSERT INTO meta (key, value) VALUES ('salt', ?)", salt.value)
  }
  return hex(await digest(salt.value + networkOf(request.headers.get('cf-connecting-ip') || 'unknown'))).slice(0, 16)
}

// Comments carry no web addresses: that is how spam and phishing get in.
// ponytail: "evil dot com" or "evil[.]com" gets past this; the owner reads every comment before it shows.
const link = /[a-z][a-z0-9+.-]*:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|ru|cn|xyz|top|info|biz|ly|me|app|dev|link|click|site|online|shop|live|gg)\b/i
const hasLink = text => link.test(text.normalize('NFKC'))

// Names that would pass for the owner. Only the owner's own answers carry them (and the Author badge).
// ponytail: look-alike letters from other alphabets get past this; moderation catches those.
const owner = new Set(['williamfan', 'fanwilliam', 'author', 'admin', 'administrator', 'moderator', 'owner', 'eastfra', 'eastfracom'])
const posesAsOwner = name => owner.has(name.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, ''))

// How many times this visitor did this kind of thing since a moment, and a note that they did it again.
const used = (sql, who, kind, since) => rows(sql, 'SELECT COUNT(*) AS n FROM hits WHERE who = ? AND kind = ? AND at > ?', who, kind, since)[0].n
function note (sql, who, kind, now) {
  sql.exec('DELETE FROM hits WHERE at < ?', now - DAY)
  sql.exec('INSERT INTO hits (who, kind, at) VALUES (?, ?, ?)', who, kind, now)
}

// A browser's long description of itself, cut down to "Chrome on Mac".
const deviceOf = agent => {
  const first = list => (list.find(([test]) => test.test(agent)) || [])[1]
  return [
    first([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]),
    first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']]),
  ].filter(Boolean).join(' on ')
}

// Writes down a visitor who said yes to being remembered, or brings their line
// up to date. worker.js sends the place along (x-place). One address cannot
// fill the list with made-up visitors: past twenty new ones a day, no more are kept.
function meet (request, sql, visitor, who, now) {
  if (!rows(sql, 'SELECT 1 FROM visitors WHERE id = ?', visitor).length) {
    if (used(sql, who, 'visitor', now - DAY) >= 20) return false
    note(sql, who, 'visitor', now)
  }
  let place = ''
  try { place = decodeURIComponent(request.headers.get('x-place') || '') } catch { /* a broken header: no place */ }
  sql.exec(`INSERT INTO visitors (id, first, last, place, device) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET last = excluded.last, place = excluded.place, device = excluded.device`,
  visitor, now, now, clean(place, 80), deviceOf(request.headers.get('user-agent') || ''))
  return true
}

// A post is known once its page has been found among the site's files, so
// nobody can fill the store with numbers for posts that do not exist.
async function known (post, request, sql, env) {
  if (typeof post !== 'string' || !/^[a-z0-9-]{1,80}$/.test(post)) return false
  if (rows(sql, 'SELECT 1 FROM posts WHERE post = ?', post).length) return true
  const page = await env.ASSETS.fetch(new Request(new URL('/notes/' + post + '/', request.url)))
  if (page.status !== 200) return false
  sql.exec('INSERT OR IGNORE INTO posts (post) VALUES (?)', post)
  return true
}

const likesOf = (sql, post) => rows(sql, 'SELECT COUNT(*) AS n FROM likes WHERE post = ?', post)[0].n
const visitorOf = value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value) ? value : ''

// What a post's page shows: approved comments only, oldest first.
function stateOf (sql, post, visitor) {
  return {
    views: rows(sql, 'SELECT views FROM posts WHERE post = ?', post)[0].views,
    likes: likesOf(sql, post),
    liked: Boolean(visitor) && rows(sql, 'SELECT 1 FROM likes WHERE post = ? AND visitor = ?', post, visitor).length > 0,
    comments: rows(sql, 'SELECT id, parent, name, body, at, mine FROM comments WHERE post = ? AND ok = 1 ORDER BY at, id LIMIT 500', post)
      .map(comment => ({ ...comment, mine: Boolean(comment.mine) })),
  }
}

function countsOf (sql) {
  const counts = {}
  const at = post => (counts[post] ||= { views: 0, likes: 0, comments: 0 })
  for (const { post, views } of rows(sql, 'SELECT post, views FROM posts')) at(post).views = views
  for (const { post, n } of rows(sql, 'SELECT post, COUNT(*) AS n FROM likes GROUP BY post')) at(post).likes = n
  for (const { post, n } of rows(sql, 'SELECT post, COUNT(*) AS n FROM comments WHERE ok = 1 GROUP BY post')) at(post).comments = n
  return counts
}

// The request's text, given up on as soon as it is longer than it should be.
async function read (request, limit = 8000) {
  const reader = request.body && request.body.getReader()
  if (!reader) return ''
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) { await reader.cancel(); throw new Error('too large') }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  chunks.reduce((at, chunk) => { all.set(chunk, at); return at + chunk.length }, 0)
  return new TextDecoder().decode(all)
}

// Two secrets compared without giving away, by how long it took, where they differ.
async function same (given, expected) {
  const [a, b] = [new Uint8Array(await digest(given)), new Uint8Array(await digest(expected))]
  let differ = 0
  for (let index = 0; index < a.length; index++) differ |= a[index] ^ b[index]
  return differ === 0
}

export async function handle (request, sql, env, now = Date.now()) {
  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/api/counts') return json(countsOf(sql))
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404)
  let data
  try { data = JSON.parse(await read(request)) } catch { return json({ error: 'That could not be read.' }, 400) }
  if (!data || typeof data !== 'object') return json({ error: 'That could not be read.' }, 400)

  // A remembered visitor who opened no post for a year is forgotten, as /privacy/ promises.
  for (const { id } of rows(sql, 'SELECT id FROM visitors WHERE last < ?', now - 365 * DAY)) forget(sql, id)

  if (url.pathname === '/api/admin') return admin(request, data, sql, env, now)

  // A page of some other site cannot send things here from a visitor's browser.
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Forbidden' }, 403)

  // A visitor who takes their yes back (Decline, after Accept).
  if (url.pathname === '/api/forget') {
    forget(sql, visitorOf(data.visitor))
    return json({ forgotten: true })
  }

  const post = data.post
  if (!await known(post, request, sql, env)) return json({ error: 'No such post.' }, 404)
  const who = await whoIs(request, sql)
  const visitor = visitorOf(data.visitor)
  // The id is remembered only for a visitor who accepted the cookie banner.
  const kept = data.consent === true && visitor && meet(request, sql, visitor, who, now) ? visitor : ''

  if (url.pathname === '/api/open') {
    // Past the limit the page still gets its answer; the view is just not counted.
    if (data.fresh === true && used(sql, who, 'view', now - HOUR) < 60) {
      note(sql, who, 'view', now)
      sql.exec('UPDATE posts SET views = views + 1 WHERE post = ?', post)
      if (kept) sql.exec('INSERT INTO opens (visitor, post, last) VALUES (?, ?, ?) ON CONFLICT (visitor, post) DO UPDATE SET times = times + 1, last = excluded.last', kept, post, now)
    }
    return json(stateOf(sql, post, visitor))
  }

  if (url.pathname === '/api/like') {
    if (!visitor) return json({ error: 'That could not be read.' }, 400)
    if (used(sql, who, 'like', now - HOUR) >= 30) return json({ error: 'Too many likes for now.' }, 429)
    note(sql, who, 'like', now)
    const liked = rows(sql, 'SELECT 1 FROM likes WHERE post = ? AND visitor = ?', post, visitor).length > 0
    if (liked) sql.exec('DELETE FROM likes WHERE post = ? AND visitor = ?', post, visitor)
    else sql.exec('INSERT INTO likes (post, visitor) VALUES (?, ?)', post, visitor)
    return json({ likes: likesOf(sql, post), liked: !liked })
  }

  if (url.pathname === '/api/comment') {
    // The form has a field no person sees. A program that fills every field
    // gives itself away, and hears that all went well.
    if (data.topic) return json({ held: true })
    if (!(data.took >= 3000)) return json({ error: 'That was quick. Wait a few seconds and send it again.' }, 429)
    const name = clean(data.name, 40).replace(/\s+/g, ' ')
    const body = clean(data.body, 2000)
    if (!name || !body) return json({ error: 'Write a name and a comment.' }, 400)
    if (hasLink(name) || hasLink(body)) return json({ error: 'Comments cannot carry web addresses. Take the link out and send it again.' }, 400)
    if (posesAsOwner(name)) return json({ error: 'That name is kept for the author. Pick another one.' }, 400)
    // The email is optional and only the owner ever sees it.
    const email = clean(data.email, 120)
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'That email address does not look right. Fix it or leave it empty.' }, 400)
    // An answer hangs under a comment that is already shown on the same post, one level deep.
    let parent = null
    if (data.parent !== null && data.parent !== undefined) {
      const [to] = rows(sql, 'SELECT id FROM comments WHERE id = ? AND post = ? AND ok = 1 AND parent IS NULL', Number(data.parent) || 0, post)
      if (!to) return json({ error: 'The comment you are answering is gone.' }, 400)
      parent = to.id
    }
    if (used(sql, who, 'comment', now - 10 * MINUTE) >= 3 || used(sql, who, 'comment', now - DAY) >= 15) {
      return json({ error: 'That is a lot of comments. Try again later.' }, 429)
    }
    // A full waiting room takes no more until it has been read.
    if (rows(sql, 'SELECT COUNT(*) AS n FROM comments WHERE ok = 0')[0].n >= 300) return json({ error: 'Comments are paused for now.' }, 429)
    note(sql, who, 'comment', now)
    const twice = rows(sql, 'SELECT 1 FROM comments WHERE post = ? AND who = ? AND body = ? AND ok = 0', post, who, body).length > 0
    if (!twice) sql.exec('INSERT INTO comments (post, parent, name, body, at, who, visitor, email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', post, parent, name, body, now, who, kept, email)
    return json({ held: true })
  }

  return json({ error: 'Not found' }, 404)
}

// The owner's side: only with the key.
async function admin (request, data, sql, env, now) {
  const key = env.BLOG_ADMIN_KEY
  if (!key || !await same(request.headers.get('authorization') || '', 'Bearer ' + key)) return json({ error: 'Forbidden' }, 403)
  const id = Number(data.id) || 0
  // Once a comment is approved, its scrambled address has done its job (spotting the same comment sent twice) and is dropped.
  if (data.do === 'approve') sql.exec("UPDATE comments SET ok = 1, who = '' WHERE id = ?", id)
  else if (data.do === 'delete') sql.exec('DELETE FROM comments WHERE id = ? OR parent = ?', id, id) // its answers go with it
  else if (data.do === 'reply') {
    const [to] = rows(sql, 'SELECT id, post, parent FROM comments WHERE id = ?', id)
    const body = clean(data.body, 2000)
    if (!to || !body) return json({ error: 'Nothing to answer, or nothing written.' }, 400)
    // Answering an answer lands beside it, under the same comment. Answering a comment still waiting also approves it.
    sql.exec("UPDATE comments SET ok = 1, who = '' WHERE id = ?", to.id)
    sql.exec('INSERT INTO comments (post, parent, name, body, at, ok, mine) VALUES (?, ?, ?, ?, ?, 1, 1)', to.post, to.parent || to.id, clean(data.name, 40) || 'William Fan', body, now)
  } else if (data.do !== 'list') return json({ error: 'Not found' }, 404)
  // Every answer carries the whole list: waiting ones first, newest on top. A
  // comment from a remembered visitor carries that visitor's number, and each
  // such visitor comes along once, with the posts they liked and opened
  // ("slug:times"). The id kept in their browser never leaves the store.
  return json({
    comments: rows(sql, `SELECT c.id, c.post, c.parent, c.name, c.body, c.at, c.ok, c.mine, c.email, v.n AS visitor
      FROM comments c LEFT JOIN visitors v ON v.id = c.visitor
      ORDER BY c.ok, c.at DESC, c.id DESC LIMIT 500`),
    visitors: rows(sql, `SELECT v.n, v.first, v.last, v.place, v.device,
        (SELECT group_concat(post, ' ') FROM likes WHERE visitor = v.id) AS liked,
        (SELECT group_concat(post || ':' || times, ' ') FROM opens WHERE visitor = v.id) AS opened
      FROM visitors v WHERE v.id IN (SELECT visitor FROM comments) ORDER BY v.n`),
  })
}
