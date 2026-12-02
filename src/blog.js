// The blog's memory: how often each post was opened, who liked it, and its
// comments. It lives in one Durable Object, which is a small always-there
// server with its own SQLite file. worker.js sends every /api/ address here.
//
//   POST /api/open      a post was opened: count the view, answer with its numbers and comments
//   POST /api/like      like a post, or take the like back
//   POST /api/comment   leave a comment; it is kept unseen until approved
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

// The visitor's network address, scrambled with a random value that never
// leaves this store. It is only used to limit how much one visitor can send.
async function whoIs (request, sql) {
  let [salt] = rows(sql, "SELECT value FROM meta WHERE key = 'salt'")
  if (!salt) {
    salt = { value: hex(crypto.getRandomValues(new Uint8Array(16))) }
    sql.exec("INSERT INTO meta (key, value) VALUES ('salt', ?)", salt.value)
  }
  return hex(await digest(salt.value + (request.headers.get('cf-connecting-ip') || 'unknown'))).slice(0, 16)
}

// How many times this visitor did this kind of thing since a moment, and a note that they did it again.
const used = (sql, who, kind, since) => rows(sql, 'SELECT COUNT(*) AS n FROM hits WHERE who = ? AND kind = ? AND at > ?', who, kind, since)[0].n
function note (sql, who, kind, now) {
  sql.exec('DELETE FROM hits WHERE at < ?', now - DAY)
  sql.exec('INSERT INTO hits (who, kind, at) VALUES (?, ?, ?)', who, kind, now)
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

  if (url.pathname === '/api/admin') return admin(request, data, sql, env, now)

  // A page of some other site cannot send things here from a visitor's browser.
  if (request.headers.get('origin') !== url.origin) return json({ error: 'Forbidden' }, 403)
  const post = data.post
  if (!await known(post, request, sql, env)) return json({ error: 'No such post.' }, 404)
  const who = await whoIs(request, sql)
  const visitor = visitorOf(data.visitor)

  if (url.pathname === '/api/open') {
    // Past the limit the page still gets its answer; the view is just not counted.
    if (data.fresh === true && used(sql, who, 'view', now - HOUR) < 60) {
      note(sql, who, 'view', now)
      sql.exec('UPDATE posts SET views = views + 1 WHERE post = ?', post)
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
    if (!twice) sql.exec('INSERT INTO comments (post, parent, name, body, at, who) VALUES (?, ?, ?, ?, ?, ?)', post, parent, name, body, now, who)
    return json({ held: true })
  }

  return json({ error: 'Not found' }, 404)
}

// The owner's side: only with the key.
async function admin (request, data, sql, env, now) {
  const key = env.BLOG_ADMIN_KEY
  if (!key || !await same(request.headers.get('authorization') || '', 'Bearer ' + key)) return json({ error: 'Forbidden' }, 403)
  const id = Number(data.id) || 0
  if (data.do === 'approve') sql.exec('UPDATE comments SET ok = 1 WHERE id = ?', id)
  else if (data.do === 'delete') sql.exec('DELETE FROM comments WHERE id = ? OR parent = ?', id, id) // its answers go with it
  else if (data.do === 'reply') {
    const [to] = rows(sql, 'SELECT id, post, parent FROM comments WHERE id = ?', id)
    const body = clean(data.body, 2000)
    if (!to || !body) return json({ error: 'Nothing to answer, or nothing written.' }, 400)
    // Answering an answer lands beside it, under the same comment. Answering a comment still waiting also approves it.
    sql.exec('UPDATE comments SET ok = 1 WHERE id = ?', to.id)
    sql.exec('INSERT INTO comments (post, parent, name, body, at, ok, mine) VALUES (?, ?, ?, ?, ?, 1, 1)', to.post, to.parent || to.id, clean(data.name, 40) || 'William Fan', body, now)
  } else if (data.do !== 'list') return json({ error: 'Not found' }, 404)
  // Every answer carries the whole list: waiting ones first, newest on top.
  return json({ comments: rows(sql, 'SELECT id, post, parent, name, body, at, ok, mine FROM comments ORDER BY ok, at DESC, id DESC LIMIT 500') })
}
