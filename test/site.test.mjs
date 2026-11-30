// Run with: node test/site.test.mjs
// Builds the real site, then checks what a visitor would trip over: a link or
// image that points at nothing, a page without exactly one h1, a stray
// "undefined". A second build with a sample note proves a new post gets a page.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../build.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pub = join(root, 'public')
build()

const pages = []
const walk = dir => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (name.endsWith('.html')) pages.push(path)
  }
}
walk(pub)
assert.ok(pages.length >= 11, 'expected the home page, projects, notes and 404')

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
  const addresses = [...html.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map(m => m[1])
  for (const set of html.matchAll(/srcset="([^"]*)"/g)) addresses.push(...set[1].split(',').map(part => part.trim().split(' ')[0]))
  for (const address of addresses) assert.ok(resolves(address), name + ' points at ' + address + ', which does not exist')
}

// A note dropped into the notes folder gets its own page and a line on the lists.
const out = mkdtempSync(join(tmpdir(), 'eastfra-'))
const written = build({ out, notesDir: join(root, 'test', 'fixtures', 'notes') })
assert.ok(written.includes('notes/sample-note/index.html'))
const note = readFileSync(join(out, 'notes/sample-note/index.html'), 'utf8')
assert.ok(note.includes('<h1>A sample note &amp; its &lt;title&gt;</h1>'), 'the title is escaped')
assert.ok(note.includes('<p>First paragraph of the sample.</p>'), 'the body is kept as written')
assert.ok(note.includes('January 2, 2026'))
for (const list of ['index.html', 'notes/index.html']) {
  assert.ok(readFileSync(join(out, list), 'utf8').includes('href="/notes/sample-note/"'), list + ' links to the note')
}
assert.ok(readFileSync(join(out, 'sitemap.xml'), 'utf8').includes('/notes/sample-note/'))

console.log('site: ' + pages.length + ' pages, links and headings ok; a new note gets a page')
