// Run with: node test/site.test.mjs
// Builds the real site, then checks what a visitor would trip over: a link or
// image that points at nothing, a page without exactly one h1, a stray
// "undefined". A second build with a sample note proves a new post gets a page,
// and the last part checks what the editor (write.mjs) saves.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { activity, build, pack, portraitDots, readCalendar, readNotes, spans, videoId } from '../build.mjs'
import { mergeSite, save, standInLogo } from '../write.mjs'
import { readSite } from '../content/site.mjs'
import trap, { heard } from '../src/worker.js'
import { handle, setup } from '../src/blog.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pub = join(root, 'public')
build()

const pages = []
const walk = dir => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    // Google's ownership file (Search Console) is one line of text with an .html name, not a page.
    else if (name.endsWith('.html') && !/^google[0-9a-f]+\.html$/.test(name)) pages.push(path)
  }
}
walk(pub)
assert.ok(pages.length >= 12, 'expected the home page, projects, the blog and 404')

// A site address resolves if the file exists, or the folder has an index.html.
const resolves = address => {
  const path = join(pub, address.split(/[?#]/)[0])
  return existsSync(path) && (statSync(path).isFile() || existsSync(join(path, 'index.html')))
}
for (const page of pages) {
  const html = readFileSync(page, 'utf8')
  const name = page.slice(pub.length)
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, name + ' should have exactly one h1')
  assert.ok(!html.includes('undefined'), name + ' contains "undefined"')
  assert.match(html, /<aside class="ask"[^>]* hidden>[\s\S]*href="\/privacy\/"[\s\S]*data-consent="no"[\s\S]*data-consent="yes"/, name + ' should ask before remembering a visitor')
  const addresses = [...html.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map(m => m[1])
  for (const set of html.matchAll(/srcset="([^"]*)"/g)) addresses.push(...set[1].split(',').map(part => part.trim().split(' ')[0]))
  for (const address of addresses) assert.ok(resolves(address), name + ' points at ' + address + ', which does not exist')
}

// A note dropped into the notes folder gets its own page and a line on the lists.
const out = mkdtempSync(join(tmpdir(), 'eastfra-'))
const written = build({ out, notesDir: join(root, 'test', 'fixtures', 'notes') })
assert.ok(written.includes('notes/sample-note/index.html'))
const note = readFileSync(join(out, 'notes/sample-note/index.html'), 'utf8')
assert.ok(note.includes('<h1 data-in>A sample note &amp; its &lt;title&gt;</h1>'), 'the title is escaped')
assert.ok(note.includes('<p>First paragraph of the sample.</p>'), 'the body is kept as written')
assert.ok(note.includes('January 2, 2026'))
assert.ok(note.includes('Edited <time datetime="2026-02-03">February 3, 2026</time>'), 'an edited post says so')
assert.ok(readFileSync(join(out, 'index.html'), 'utf8').includes('<img src="/img/bid-estimator-800.webp"'), "the home page shows the post's picture")
for (const list of ['index.html', 'notes/index.html']) {
  assert.ok(readFileSync(join(out, list), 'utf8').includes('href="/notes/sample-note/"'), list + ' links to the note')
}
assert.ok(readFileSync(join(out, 'sitemap.xml'), 'utf8').includes('/notes/sample-note/'))

// What makes it a blog: reading time, tags with a page each, share links and
// a place for comments.
assert.ok(note.includes('1 min read'))
assert.ok(note.includes('<a href="/notes/tags/sample-notes/">Sample notes</a>'), 'the post links to its tags')
assert.ok(note.includes('https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Feastfra.com%2Fnotes%2Fsample-note%2F'))
assert.ok(note.includes('data-post="sample-note"') && note.includes('/blog.js?v='), 'the post has its comments and the script for them')
const tagged = readFileSync(join(out, 'notes/tags/sample-notes/index.html'), 'utf8')
assert.ok(tagged.includes('href="/notes/sample-note/"') && tagged.includes('<h1 class="caps" data-in>Sample notes</h1>'))
assert.ok(!written.includes('feed.xml') && !note.includes('feed.xml'), 'the site has no feed')

// A post without a screenshot stops the build.
const bare = mkdtempSync(join(tmpdir(), 'eastfra-bare-'))
writeFileSync(join(bare, '2026-01-03-no-picture.html'), '<!--\ntitle: No picture\n-->\n<p>Text only.</p>\n')
assert.throws(() => build({ out, notesDir: bare }), /needs a screenshot/)

// The editor: a new post gets a dated file and no "Edited"; saving a post
// that is already published stamps the day; what it writes, the build reads.
const dir = mkdtempSync(join(tmpdir(), 'eastfra-write-'))
const text = '<p>Hello & goodbye.</p><img src="/img/bid-estimator-800.webp" alt="">'
const file = save({ title: ' My first  post! ', body: text }, { dir, published: () => false, date: '2026-03-04' })
assert.equal(file, '2026-03-04-my-first-post.html')
assert.equal(readNotes(dir)[0].edited, '')
save({ file, title: 'My first post', summary: 'Short.', body: text + '<p>More.</p>' }, { dir, published: () => true, date: '2026-03-05' })
const [saved] = readNotes(dir)
assert.deepEqual([saved.title, saved.summary, saved.edited, saved.body], ['My first post', 'Short.', '2026-03-05', text + '<p>More.</p>'])
assert.throws(() => save({ title: 'No picture', body: '<p>Text only.</p>' }, { dir }), /screenshot/)
assert.throws(() => save({ title: 'Sneaky --> title', body: text }, { dir }), /-->/)
assert.throws(() => save({ file: '../../build.mjs', title: 'Elsewhere', body: text }, { dir }), /Unknown post/)
// Tags are saved tidied, and a saved post keeps them when the build reads it back.
save({ file, title: 'My first post', tags: ' Lean,  quantum physics ,,Lean ', body: text }, { dir, published: () => true, date: '2026-03-05' })
assert.deepEqual(readNotes(dir)[0].tags, ['Lean', 'quantum physics'])
assert.throws(() => save({ file, title: 'My first post', tags: '量子', body: text }, { dir }), /English letters/)
// A draft is kept beside the posts, built only for the editor's preview, and
// takes the day it stops being a draft as its date.
const drafts = mkdtempSync(join(tmpdir(), 'eastfra-drafts-'))
const draft = save({ title: 'Not yet', draft: true, body: text }, { dir, drafts, published: () => false, date: '2026-03-06' })
assert.ok(existsSync(join(drafts, draft)) && !existsSync(join(dir, draft)))
assert.ok(!build({ out, notesDir: dir }).includes('notes/not-yet/index.html'), 'the live site leaves a draft out')
assert.ok(build({ out: mkdtempSync(join(tmpdir(), 'eastfra-preview-')), notesDir: dir, draftsDir: drafts }).includes('notes/not-yet/index.html'))
assert.throws(() => save({ file, title: 'My first post', draft: true, body: text }, { dir, drafts }), /out of drafts/)
assert.equal(save({ file: draft, title: 'Not yet', body: text }, { dir, drafts, published: () => false, date: '2026-03-09' }), '2026-03-09-not-yet.html')
assert.ok(!existsSync(join(drafts, draft)) && readNotes(dir).some(note => note.slug === 'not-yet'))

// GitHub's calendar page: each day's count is read from its tooltip and its shade from
// data-level; weeks run Sunday to Saturday, and a day outside the range is null.
// A day that is not a real date or has a shade GitHub does not use is left out.
const calendar = readCalendar(`
  <td data-date="2026-11-29" id="d2" data-level="2"></td><td data-date="2026-11-28" id="d1" data-level="0"></td>
  <td tabindex="0" data-ix="0" id="d3" data-date="2026-11-30" data-level="1"></td>
  <td id="d4" data-date="2026-13-45" data-level="1"></td><td id="d5" data-date="2026-12-01" data-level="9"></td>
  <tool-tip for="d1" class="sr-only">No contributions on November 28th.</tool-tip>
  <tool-tip for="d2" class="sr-only">12 contributions on November 29th.</tool-tip>
  <tool-tip for="d3" class="sr-only">1 contribution on November 30th.</tool-tip>`)
assert.deepEqual(calendar, [['2026-11-28', 0, 0], ['2026-11-29', 12, 2], ['2026-11-30', 1, 1]])
const year = activity(calendar)
assert.equal(year.total, 13)
assert.deepEqual(year.weeks.map(week => week.days), [[null, null, null, null, null, null, 0], [2, 1, null, null, null, null, null]])
// A month gets its name only where three weeks of room follow: January has it here, the lone December week does not.
const winter = activity(Array.from({ length: 35 }, (_, day) => [new Date(Date.UTC(2026, 11, 27 + day)).toISOString().slice(0, 10), 1, 1]))
assert.deepEqual(winter.weeks.map(week => week.month), ['', 'Jan', '', '', ''])

// Project tiles always fill whole rows of 12 columns; the group's name tile takes 3 of the first row.
for (let count = 1; count <= 9; count++) {
  const widths = spans(count)
  assert.equal(widths.length, count)
  assert.equal((3 + widths.reduce((sum, width) => sum + width, 0)) % 12, 0, count + ' tiles leave a gap')
}

// The master view: what it sends becomes the next content file. Order and group follow the
// rows as dragged, empty optional lines drop out, the parts it does not edit stay, and
// content that would break a page is refused with a sentence.
const now = readSite()
const sent = () => JSON.parse(JSON.stringify({ site: now.site, projects: now.projects }))
const moved = sent()
moved.site.home = ['blog', 'hackathon', 'github', 'personal', 'working', 'listening']
moved.site.hello = '  Hello   again. '
moved.site.listening = { title: 'Vocalise', artist: 'Sergei Rachmaninoff', url: '' }
moved.projects.reverse()
moved.projects[0].group = 'personal'
moved.projects[0].rows.push(['My part', '   '])
moved.projects[0].extra = 'not a field'
const merged = mergeSite(now, moved)
assert.deepEqual(merged.site.home, moved.site.home)
assert.deepEqual([merged.site.hello, merged.site.url, merged.site.listening], ['Hello again.', now.site.url, { title: 'Vocalise', artist: 'Sergei Rachmaninoff' }])
assert.deepEqual(merged.projects.map(project => project.slug), now.projects.map(project => project.slug).reverse())
assert.equal(merged.projects[0].group, 'personal')
assert.ok(!merged.projects[0].rows.some(row => row[0] === 'My part' && !row[1].trim()) && !('extra' in merged.projects[0]))
assert.deepEqual(merged.smaller, now.smaller)
const broken = change => { const next = sent(); change(next); return () => mergeSite(now, next) }
assert.throws(broken(next => { next.projects[0].group = 'elsewhere' }), /group that does not exist/)
assert.throws(broken(next => { next.projects[1].slug = next.projects[0].slug }), /share the address name/)
assert.throws(broken(next => { next.projects[0].figure = null }), /needs a screenshot/)
assert.throws(broken(next => { next.projects[0].links = [['Code', 'javascript:alert(1)']] }), /web address/)
assert.throws(broken(next => { next.site.home.push('sidebar') }), /neither a tile nor a project group/)
assert.throws(broken(next => { next.site.hello = '' }), /site.hello/)
assert.ok(standInLogo('<b>eta').includes('>B</text>') && !standInLogo('<b>eta').includes('<b>'))

// The master view moves things on the real pages, so the pages say what each thing is:
// the home page's parts in the order of site.home, and every project's card.
const homeHtml = readFileSync(join(pub, 'index.html'), 'utf8')
assert.deepEqual([...homeHtml.matchAll(/data-block="([a-z0-9-]+)"/g)].map(found => found[1]), ['hello', ...now.site.home])
assert.deepEqual([...homeHtml.matchAll(/<li[^>]* data-project="([a-z0-9-]+)"/g)].map(found => found[1]).sort(), now.projects.map(project => project.slug).sort())
// A tile's size is kept, one set back to the tile's own is dropped, and what is not a size is refused.
const sized = sent()
sized.site.sizes = { github: 'L', working: '' }
assert.deepEqual(mergeSite(now, sized).site.sizes, { github: 'L' })
const plain = sent()
delete plain.site.sizes
assert.equal('sizes' in mergeSite({ ...now, site: { ...now.site, sizes: { github: 'L' } } }, plain).site, false)
assert.throws(broken(next => { next.site.sizes = { blog: 'L' } }), /only the tiles/)
assert.throws(broken(next => { next.site.sizes = { github: 'XL' } }), /only the tiles/)

// Home tiles fill whole rows in whatever order they are put: the usual three share
// a row as they are, two of them stretch to fill it, and a full-width tile stands alone.
assert.deepEqual(pack([5, 3, 4, 12]), [5, 3, 4, 12])
assert.deepEqual(pack([5, 3, 12, 4]), [8, 4, 12, 12])
assert.deepEqual(pack([6, 2, 4, 6], 6), [6, 2, 4, 6])
for (const order of [[3, 4, 5], [12, 5, 4, 3], [4, 12, 3, 5], [3], []]) {
  let row = 0
  for (const width of pack(order)) { row += width; assert.ok(row <= 12); if (row === 12) row = 0 }
  assert.equal(row, 0, 'tiles in the order ' + order + ' leave a hole')
}

// The dot portrait: 60 columns of sizes 0 to 7, with both empty and full cells.
const dots = portraitDots(readFileSync(join(root, 'content', 'portrait-on-dark.svg'), 'utf8'))
assert.ok(dots.length > 60 && dots.every(row => /^[0-7]{60}$/.test(row)))
assert.ok(dots.join('').includes('0') && dots.join('').includes('7'))

// The honeypot writes down every visit, hands a settings file with made-up values (new each
// time) to anyone asking for .env, and leaves every other bait address to the site's own 404.
const hits = []
const log = console.log
console.log = line => hits.push(JSON.parse(line))
const site404 = { ASSETS: { fetch: async () => new Response('not found', { status: 404 }) } }
const bait = async path => trap.fetch(new Request('https://eastfra.com' + path, { headers: { 'user-agent': 'scanner' } }), site404)
const [first, second] = [await (await bait('/.env')).text(), await (await bait('/.env.production')).text()]
const login = await bait('/wp-login.php')
console.log = log
assert.match(first, /^DB_PASSWORD=\w{20}$/m)
assert.notEqual(first, second)
assert.equal(login.status, 404)
assert.deepEqual(hits.map(hit => hit.trap), ['/.env', '/.env.production', '/wp-login.php'])
assert.equal(hits[0].agent, 'scanner')

// What is playing: Last.fm's answer is cut down to a title, an artist and whether it is playing
// now; an answer without a track (an error, an empty list) gives nothing.
assert.deepEqual(
  heard({ recenttracks: { track: [{ name: 'Vocalise', artist: { '#text': 'Sergei Rachmaninoff' }, '@attr': { nowplaying: 'true' } }, { name: 'An older one' }] } }),
  { title: 'Vocalise', artist: 'Sergei Rachmaninoff', playing: true })
assert.deepEqual(heard({ recenttracks: { track: { name: 'x'.repeat(500), artist: {} } } }), { title: 'x'.repeat(200), artist: '', playing: false })
assert.deepEqual(heard({ error: 6, message: 'User not found' }), {})

// The record's picture is named after the video's id, so only a real YouTube id gets through.
assert.deepEqual(
  ['https://www.youtube.com/watch?v=rEGOihjqO9w&t=30s', 'https://music.youtube.com/watch?v=rEGOihjqO9w', 'https://youtu.be/rEGOihjqO9w', 'https://www.youtube.com/live/rEGOihjqO9w'].map(videoId),
  Array(4).fill('rEGOihjqO9w'))
assert.deepEqual(
  [undefined, '', 'https://music.youtube.com/search?q=vocalise', 'https://www.youtube.com/watch?v=../../etc', 'https://notyoutube.com/watch?v=rEGOihjqO9w', 'https://example.com/?v=rEGOihjqO9w'].map(videoId),
  Array(6).fill(''))
assert.ok(readFileSync(join(pub, 'index.html'), 'utf8').includes('<div class="disc"><img src="/img/tune-' + videoId(now.site.listening.url) + '.jpg"'), 'the record wears the picture of its video')

// The blog's store (src/blog.js), run on a real SQLite in memory. Only /notes/real-post/ exists.
const db = new DatabaseSync(':memory:')
const sql = { exec: (query, ...values) => { const found = db.prepare(query).all(...values); return { toArray: () => found } } }
setup(sql)
const blogEnv = { BLOG_ADMIN_KEY: 'the-test-key', ASSETS: { fetch: async request => new Response('', { status: new URL(request.url).pathname === '/notes/real-post/' ? 200 : 404 }) } }
let clock = Date.UTC(2026, 11, 2)
const blog = async (path, data, { ip = '203.0.113.1', origin = 'https://eastfra.com', key, env = blogEnv, more = {} } = {}) => {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...more }
  if (origin) headers.origin = origin
  if (key) headers.authorization = 'Bearer ' + key
  const body = typeof data === 'string' ? data : JSON.stringify(data)
  const reply = await handle(new Request('https://eastfra.com/api/' + path, { method: 'POST', headers, body }), sql, env, clock += 1000)
  return [reply.status, await reply.json()]
}
const me = '11111111-2222-3333-4444-555555555555'
const open = async () => (await blog('open', { post: 'real-post', visitor: me }))[1]
const admin = async (action, key = 'the-test-key') => blog('admin', action, { key, origin: '' })

// Views and likes: only for a post that exists, only from the site's own pages; a like can be taken back.
assert.equal((await blog('open', { post: 'made-up', fresh: true }))[0], 404)
assert.equal((await blog('open', { post: '../admin', fresh: true }))[0], 404)
assert.deepEqual(await blog('open', { post: 'real-post', visitor: me, fresh: true }), [200, { views: 1, likes: 0, liked: false, comments: [] }])
assert.equal((await open()).views, 1, 'a reload is not another view')
assert.equal((await blog('like', { post: 'real-post', visitor: me }, { origin: 'https://elsewhere.example' }))[0], 403)
assert.deepEqual(await blog('like', { post: 'real-post', visitor: me }), [200, { likes: 1, liked: true }])
assert.deepEqual(await blog('like', { post: 'real-post', visitor: me }), [200, { likes: 0, liked: false }])
assert.equal((await blog('like', { post: 'real-post', visitor: 'not-an-id' }))[0], 400)
assert.equal((await blog('open', 'x'.repeat(9000)))[0], 400, 'an oversized request is not read')

// A comment waits unseen until approved. A program that fills the hidden field hears "held"
// and leaves nothing; one sent the moment the page opened is turned away.
const words = { post: 'real-post', name: '  Ada\n Lovelace ', body: '<script>alert(1)</script>\n\n\n\nSecond line', took: 5000 }
assert.deepEqual(await blog('comment', { ...words, topic: 'buy now' }), [200, { held: true }])
assert.equal((await blog('comment', { ...words, took: 200 }))[0], 429)
assert.equal((await blog('comment', { ...words, body: '   ' }))[0], 400)
assert.deepEqual(await blog('comment', words), [200, { held: true }])
assert.deepEqual((await open()).comments, [], 'nothing shows before approval')
assert.equal((await admin({ do: 'list' }, 'a-wrong-key'))[0], 403)
assert.equal((await blog('admin', { do: 'list' }, { origin: '' }))[0], 403)
assert.equal((await blog('admin', { do: 'list' }, { key: 'undefined', origin: '', env: { ...blogEnv, BLOG_ADMIN_KEY: undefined } }))[0], 403, 'with no key set, nobody is let in')
const [, { comments: [waiting, ...others] }] = await admin({ do: 'list' })
assert.equal(others.length, 0, 'the hidden-field, too-quick and empty ones were not kept')
assert.deepEqual([waiting.name, waiting.body, waiting.ok], ['Ada Lovelace', '<script>alert(1)</script>\n\nSecond line', 0])

// An answer goes under a comment that is shown, never under one still waiting.
assert.equal((await blog('comment', { ...words, body: 'An early answer', parent: waiting.id }))[0], 400)
await admin({ do: 'approve', id: waiting.id })
assert.deepEqual((await open()).comments.map(comment => [comment.name, comment.parent, comment.mine]), [['Ada Lovelace', null, false]])
assert.deepEqual(await blog('comment', { ...words, name: 'Bob', body: 'An answer', parent: waiting.id }), [200, { held: true }])
// The owner's answer shows at once, marked as theirs.
await admin({ do: 'reply', id: waiting.id, body: 'Thank you.', name: 'William F.' })
assert.deepEqual((await open()).comments.map(comment => [comment.name, comment.parent, comment.mine]), [['Ada Lovelace', null, false], ['William F.', waiting.id, true]])
assert.deepEqual((await blog('', null, { origin: '' }))[0], 400)

// One address gets three comments in ten minutes; another address is not held back by it.
assert.equal((await blog('comment', { ...words, body: 'Third' }))[0], 200)
assert.equal((await blog('comment', { ...words, body: 'Fourth' }))[0], 429)
assert.equal((await blog('comment', { ...words, body: 'From elsewhere' }, { ip: '203.0.113.2' }))[0], 200)

// The numbers beside the lists count approved comments only; deleting a comment takes its answers along.
const counts = async () => (await handle(new Request('https://eastfra.com/api/counts'), sql, blogEnv)).json()
assert.deepEqual(await counts(), { 'real-post': { views: 1, likes: 0, comments: 2 } })
const [, { comments: left }] = await admin({ do: 'delete', id: waiting.id })
assert.deepEqual(left.map(comment => comment.body).sort(), ['From elsewhere', 'Third'])
assert.deepEqual(await counts(), { 'real-post': { views: 1, likes: 0, comments: 0 } })

// No web addresses and no names that pass for the owner; a dotted word that is not an address is fine.
for (const body of ['See https://evil.example/login', 'go to www.example.org', 'free at bit.ly/x', 'ｗｗｗ．example．com']) {
  assert.equal((await blog('comment', { ...words, body }, { ip: '203.0.113.3' }))[0], 400, body)
}
for (const name of ['William F.', 'william_f', 'ADMIN', 'Ｗｉｌｌｉａｍ Ｆ']) {
  assert.equal((await blog('comment', { ...words, name, body: 'Hi' }, { ip: '203.0.113.3' }))[0], 400, name)
}
assert.equal((await blog('comment', { ...words, body: 'Node.js, e.g. this' }, { ip: '203.0.113.3' }))[0], 200)
// An IPv6 line is one visitor however many of its addresses it uses; the next line over is someone else.
for (const ip of ['2001:db8:0:1::5', '2001:0DB8::1:9:9:9:9', '2001:db8:0:1:ffff::1']) {
  assert.equal((await blog('comment', { ...words, body: 'From ' + ip }, { ip }))[0], 200, ip)
}
assert.equal((await blog('comment', { ...words, body: 'One more' }, { ip: '2001:db8:0:1:abcd::2' }))[0], 429)
assert.equal((await blog('comment', { ...words, body: 'Next line over' }, { ip: '2001:db8:0:2::1' }))[0], 200)

// Who commented. A visitor who accepted the cookie banner gets a number, and the owner's list
// says where they wrote from, with what, and what else they did. One who did not is only a name.
const guest = { ip: '203.0.113.9', more: { 'x-place': encodeURIComponent('Łódź, PL'), 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' } }
const her = 'aaaaaaaa-2222-3333-4444-555555555555'
await blog('open', { post: 'real-post', visitor: her, consent: true, fresh: true }, guest)
await blog('like', { post: 'real-post', visitor: her, consent: true }, guest)
assert.equal((await blog('comment', { ...words, name: 'Grace', body: 'With a yes', email: 'not an address', visitor: her, consent: true }, guest))[0], 400)
await blog('comment', { ...words, name: 'Grace', body: 'With a yes', email: 'grace@example.com', visitor: her, consent: true }, guest)
await blog('comment', { ...words, name: 'Nobody', body: 'Without a yes', visitor: 'bbbbbbbb-2222-3333-4444-555555555555' }, guest)
const [, seen] = await admin({ do: 'list' })
const by = body => seen.comments.find(comment => comment.body === body)
assert.deepEqual([by('With a yes').visitor, by('With a yes').email, by('Without a yes').visitor, by('Without a yes').email], [1, 'grace@example.com', null, ''])
assert.deepEqual(seen.visitors.map(({ n, place, device, liked, opened }) => [n, place, device, liked, opened]), [[1, 'Łódź, PL', 'Chrome on Mac', 'real-post', 'real-post:1']], 'only the visitor who said yes is remembered')
await admin({ do: 'approve', id: by('With a yes').id })
assert.ok(!JSON.stringify(await open()).includes('grace@') && !('visitor' in (await open()).comments[0]), 'the page is never told an email or who a visitor is')
setup(sql) // a store that already has the new columns starts again without complaint
// A yes taken back: the visitor's line goes, the comment stays and is tied to nobody.
await blog('forget', { visitor: her }, guest)
const [, after] = await admin({ do: 'list' })
assert.deepEqual([after.visitors.length, after.comments.find(comment => comment.body === 'With a yes').visitor, db.prepare('SELECT COUNT(*) AS n FROM opens').get().n], [0, null, 0])
// What /privacy/ promises: an approved comment keeps no scrambled address, and a
// remembered visitor who opens no post for a year is forgotten on their own.
const approved = db.prepare("SELECT SUM(who = '') AS clean, COUNT(*) AS n FROM comments WHERE ok = 1").get()
assert.ok(approved.n > 0 && approved.clean === approved.n, 'approved comments carry no scrambled address')
const visitors = () => db.prepare('SELECT COUNT(*) AS n FROM visitors').get().n
await blog('open', { post: 'real-post', visitor: '99999999-2222-3333-4444-555555555555', consent: true, fresh: true }, guest)
assert.equal(visitors(), 1)
clock += 364 * 86400000
await blog('open', { post: 'real-post', fresh: false })
assert.equal(visitors(), 1, 'kept within the year')
clock += 2 * 86400000
await blog('open', { post: 'real-post', fresh: false })
assert.equal(visitors(), 0, 'forgotten after a year without a post')
// The place cannot be sent from outside: the Worker writes its own over it.
const passed = await trap.fetch(new Request('https://eastfra.com/api/open', { method: 'POST', headers: { 'x-place': 'Mars' }, body: '{}' }),
  { BLOG: { idFromName: () => 'blog', get: () => ({ fetch: async request => new Response(request.headers.get('x-place')) }) } }, {})
assert.equal(await passed.text(), '')

console.log('site: ' + pages.length + ' pages, links and headings ok; a new note gets a page, tags and share links; the editor saves what the build reads; changes from the master view are checked; home tiles fill their rows; the honeypot logs and answers; the song feed is read; comments wait for approval, likes and views are counted; a visitor is remembered only after a yes, and forgotten after a no; the pages mark what the master view moves, and a tile takes a size')
