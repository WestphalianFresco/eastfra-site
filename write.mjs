// The blog editor.   Run: node write.mjs
// Opens a writing page in the browser: a title, a text space, screenshots by
// paste or drop, Save (local preview) and Publish (deploy, commit, push).
// It only listens on this Mac, and every request that changes something must
// carry the token that is printed into the page, so no other website open in
// the browser can save or publish through it.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, readNotes } from './build.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const pub = join(root, 'public')
const notesDir = join(root, 'content', 'notes')
const port = Number(process.env.PORT) || 4173
const token = randomBytes(24).toString('hex')

// ---------- a post as a file ----------

export const slugOf = title => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')

// The exact text of a note file. build.mjs reads this format back.
export function noteText ({ title, summary, edited, body }) {
  const head = ['title: ' + title, summary && 'summary: ' + summary, edited && 'edited: ' + edited].filter(Boolean)
  return '<!--\n' + head.join('\n') + '\n-->\n' + body.trim() + '\n'
}

// A post counts as published once it is in the last git commit. Saving a
// published post again is an edit, and that is what puts "Edited" on the page.
const isPublished = file =>
  spawnSync('git', ['cat-file', '-e', 'HEAD:content/notes/' + file], { cwd: root }).status === 0

const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

export function save ({ file = '', title = '', summary = '', body = '' }, { dir = notesDir, published = isPublished, date = today() } = {}) {
  const oneLine = text => String(text).replace(/\s+/g, ' ').trim()
  title = oneLine(title)
  summary = oneLine(summary)
  if (!title) throw new Error('The post needs a title.')
  if ((title + summary).includes('-->')) throw new Error('The title and summary cannot contain "-->".')
  if (!/<img[^>]*\ssrc="/.test(body)) throw new Error('Every post needs a screenshot. Paste or drop one into the text.')
  if (file) {
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.html$/.test(file) || !existsSync(join(dir, file))) throw new Error('Unknown post: ' + file)
  } else {
    const slug = slugOf(title)
    if (!slug) throw new Error('The title needs some English letters or digits; the page address is made from it.')
    file = date + '-' + slug + '.html'
    if (existsSync(join(dir, file))) throw new Error('There is already a post from today with this title.')
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, file), noteText({ title, summary, body, edited: published(file) ? date : '' }))
  return file
}

// ---------- pictures ----------

function saveImage (bytes) {
  // The page converts every picture to WebP before sending it (which also
  // drops camera and location data), so WebP is the only thing accepted.
  const isWebp = bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
  if (!isWebp) throw new Error('Pictures must arrive as WebP. Use Chrome for the editor.')
  // Named after its content: the live site caches /img for a year.
  const name = createHash('sha256').update(bytes).digest('hex').slice(0, 12) + '.webp'
  mkdirSync(join(pub, 'img', 'notes'), { recursive: true })
  writeFileSync(join(pub, 'img', 'notes', name), bytes)
  return '/img/notes/' + name
}

// ---------- publishing ----------

// ponytail: runs the steps one after another and blocks the editor while it
// does (about half a minute). Fine for one writer; make it async if that hurts.
function publish (title) {
  const steps = [
    ['npx', ['--yes', 'wrangler@4', 'deploy']],
    ['git', ['add', 'content', 'public']],
    ['git', ['commit', '-m', 'Blog: ' + (title || 'update')]],
    ['git', ['push']],
  ]
  let log = ''
  for (const [command, args] of steps) {
    if (args[0] === 'commit' && spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root }).status === 0) {
      log += '\nNothing new to commit.\n'
      break
    }
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' })
    log += '$ ' + command + ' ' + args.join(' ') + '\n' + (result.stdout || '') + (result.stderr || '')
    if (result.status !== 0) return { ok: false, log: log + '\nStopped: this step failed.' }
  }
  return { ok: true, log: log + '\nPublished.' }
}

// ---------- the writing page ----------

const page = () => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Write | eastfra.com</title>
<link rel="stylesheet" href="/styles.css">
<style>
  .bar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; padding-block: 0.75rem; background: var(--paper); border-bottom: 1px solid var(--rule); }
  .bar .space { flex: 1; }
  button, select, input { font: inherit; color: inherit; background: none; border: 1px solid var(--rule); border-radius: 0; padding: 0.3rem 0.65rem; }
  button:hover:not(:disabled), #publish { background: var(--mark); }
  button:disabled { opacity: 0.45; }
  .field { display: block; width: 100%; border: 0; border-bottom: 1px solid var(--rule); padding: 0.6rem 0; }
  #title { margin-top: 1.5rem; font: 800 clamp(2.5rem, 6vw, 4.5rem)/1 var(--display); }
  #body { min-height: 55vh; padding-block: 1.5rem; outline: none; }
  #body:empty::before { content: "Write here. Paste or drop a screenshot anywhere in the text."; color: var(--soft); }
  #log { white-space: pre-wrap; font: 0.9rem/1.45 var(--mono); padding-bottom: 3rem; }
  dialog { border: 1px solid var(--ink); background: var(--paper); color: var(--ink); width: min(32rem, 90vw); }
  dialog input { width: 100%; margin-block: 0.6rem 1rem; }
</style>
<main class="wrap">
  <div class="bar" id="bar">
    <select id="pick" aria-label="Post"></select>
    <button data-block="p">Text</button>
    <button data-block="h2">Heading</button>
    <button data-block="h3">Small heading</button>
    <button data-command="bold">Bold</button>
    <button data-command="insertUnorderedList">List</button>
    <button data-block="blockquote">Quote</button>
    <button data-block="pre">Code</button>
    <button id="link">Link</button>
    <button id="image">Screenshot</button>
    <input id="file" type="file" accept="image/*" hidden>
    <span class="space"></span>
    <button id="save" disabled>Save</button>
    <a id="view" target="_blank" hidden>Preview</a>
    <button id="publish">Publish</button>
  </div>
  <input class="field" id="title" placeholder="Title" aria-label="Title">
  <input class="field" id="summary" placeholder="One sentence for search results (optional)" aria-label="Summary">
  <div class="prose" id="body" contenteditable="true" aria-label="Post text"></div>
  <pre id="log" aria-live="polite"></pre>
</main>
<dialog id="ask"><form method="dialog"><label><span id="ask-label"></span><input id="ask-input"></label><button value="ok">OK</button> <button value="">Cancel</button></form></dialog>
<script>
const token = '${token}'
let notes = ${JSON.stringify(readNotes(notesDir).map(({ file, slug, title, summary, body }) => ({ file, slug, title, summary, body }))).replace(/</g, '\\u003c')}
const $ = id => document.getElementById(id)
const body = $('body')
let file = ''     // the post being edited; empty for a new one
let loaded = ''   // what the fields held when last opened or saved

// What gets saved: the text space's HTML without inline styles, classes or
// spans. The live site refuses inline styles anyway.
function clean () {
  const copy = body.cloneNode(true)
  copy.querySelectorAll('[style], [class]').forEach(el => { el.removeAttribute('style'); el.removeAttribute('class') })
  copy.querySelectorAll('span, font').forEach(el => el.replaceWith(...el.childNodes))
  // Loose text at the top level (the first line typed into an empty space has
  // no paragraph around it yet) is gathered into paragraphs.
  let paragraph = null
  for (const node of [...copy.childNodes]) {
    if (node.nodeType === 1 && /^(P|H2|H3|UL|OL|PRE|BLOCKQUOTE|IMG|DIV)$/.test(node.tagName)) { paragraph = null; continue }
    if (!paragraph) {
      if (!node.textContent.trim()) continue
      paragraph = document.createElement('p')
      node.before(paragraph)
    }
    paragraph.append(node)
  }
  return copy.innerHTML.trim()
}
const state = () => JSON.stringify([$('title').value, $('summary').value, clean()])
const dirty = () => state() !== loaded
function refresh () {
  $('save').disabled = !dirty()
  const note = notes.find(note => note.file === file)
  $('view').hidden = !note
  if (note) $('view').href = '/notes/' + note.slug + '/'
}
function list () {
  $('pick').replaceChildren(new Option('New post', ''), ...notes.map(note => new Option(note.title, note.file)))
  $('pick').value = file
}
function show (name) {
  const note = notes.find(note => note.file === name) || { file: '', title: '', summary: '', body: '' }
  file = note.file
  $('title').value = note.title
  $('summary').value = note.summary
  body.innerHTML = note.body
  loaded = state()
  list()
  refresh()
}
const log = text => { $('log').textContent = text }

async function post (path, data) {
  const response = await fetch(path, { method: 'POST', headers: { 'x-token': token }, body: data })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

// A small question box. The place of the cursor in the text is kept, because
// typing in the box moves it away.
function ask (label, value = '') {
  const selection = getSelection()
  const range = selection.rangeCount && body.contains(selection.anchorNode) ? selection.getRangeAt(0) : null
  $('ask-label').textContent = label
  $('ask-input').value = value
  $('ask').showModal()
  return new Promise(done => {
    $('ask').onclose = () => {
      body.focus()
      if (range) { selection.removeAllRanges(); selection.addRange(range) }
      done($('ask').returnValue === 'ok' ? $('ask-input').value.trim() : null)
    }
  })
}

const attribute = text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

async function addImage (blob) {
  try {
    const alt = await ask('Describe the picture in a few words, for people who cannot see it.')
    if (alt === null) return
    // Redrawn at most 1600 pixels wide and stored as WebP: small to load, and
    // nothing of the original file (camera, place, time) comes along.
    const picture = await createImageBitmap(blob)
    const scale = Math.min(1, 1600 / picture.width)
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) })
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height)
    const webp = await new Promise(done => canvas.toBlob(done, 'image/webp', 0.9))
    const { src } = await post('/upload', webp)
    document.execCommand('insertHTML', false, '<img src="' + src + '" width="' + canvas.width + '" height="' + canvas.height + '" alt="' + attribute(alt) + '">')
    refresh()
  } catch (error) { log('Picture not added: ' + error.message) }
}

async function save () {
  const result = await post('/save', JSON.stringify({ file, title: $('title').value, summary: $('summary').value, body: clean() }))
  notes = result.notes
  file = result.file
  loaded = state()
  list()
  refresh()
  log('Saved. Preview shows it as it will look. It is not live until you press Publish.')
}

// ponytail: formatting uses the browser's built-in execCommand. It is marked
// as old but every browser still has it; swap in an editor library if it goes.
document.execCommand('defaultParagraphSeparator', false, 'p')
$('bar').addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault() }) // keep the cursor in the text
$('bar').addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.block) document.execCommand('formatBlock', false, button.dataset.block)
  if (button.dataset.command) document.execCommand(button.dataset.command)
  refresh()
})
$('link').addEventListener('click', async () => {
  const address = await ask('Link address', 'https://')
  if (!address) return
  if (!/^https?:\\/\\//.test(address)) return log('A link has to start with http:// or https://')
  document.execCommand('createLink', false, address)
  refresh()
})
$('image').addEventListener('click', () => $('file').click())
$('file').addEventListener('change', () => { if ($('file').files[0]) addImage($('file').files[0]); $('file').value = '' })
body.addEventListener('paste', event => {
  // Pictures go through addImage; everything else arrives as plain text, so
  // styling copied from other apps never gets into a post.
  event.preventDefault()
  const picture = [...event.clipboardData.files].find(item => item.type.startsWith('image/'))
  if (picture) addImage(picture)
  else document.execCommand('insertText', false, event.clipboardData.getData('text/plain'))
})
body.addEventListener('dragover', event => event.preventDefault())
body.addEventListener('drop', event => {
  const picture = [...event.dataTransfer.files].find(item => item.type.startsWith('image/'))
  if (picture) { event.preventDefault(); body.focus(); addImage(picture) }
})
document.addEventListener('input', refresh)
$('pick').addEventListener('change', () => {
  if (dirty()) { $('pick').value = file; return log('Save this post first, then switch.') }
  show($('pick').value)
})
$('save').addEventListener('click', () => save().catch(error => log('Not saved: ' + error.message)))
$('publish').addEventListener('click', async () => {
  try {
    if (dirty()) await save()
    log('Publishing. This takes about half a minute.')
    $('publish').disabled = true
    const result = await post('/publish', JSON.stringify({ title: $('title').value }))
    log(result.log)
  } catch (error) { log('Not published: ' + error.message) }
  $('publish').disabled = false
})
addEventListener('beforeunload', event => { if (dirty()) event.preventDefault() }) // do not lose unsaved text
show('')
</script>
</html>
`

// ---------- the server ----------

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' }

const send = (res, status, type, data) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(data) }
const json = (res, status, data) => send(res, status, 'application/json', JSON.stringify(data))

// The site itself, straight from public/, so Preview shows the real pages.
function sendFile (res, pathname) {
  let path
  try { path = normalize(join(pub, decodeURIComponent(pathname))) } catch { return send(res, 400, 'text/plain', 'Bad address') }
  if (path !== pub && !path.startsWith(pub + sep)) return send(res, 404, 'text/plain', 'Not found')
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
  if (!existsSync(path)) return send(res, 404, 'text/plain', 'Not found')
  send(res, 200, types[extname(path)] || 'application/octet-stream', readFileSync(path))
}

function readBody (req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) { reject(new Error('That is too large.')); req.destroy() } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function handle (req, res) {
  // Only answer when addressed as this Mac, and only change things for a
  // request that carries the page's token.
  if (!['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host)) return send(res, 403, 'text/plain', 'Forbidden')
  const { pathname } = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'GET') return pathname === '/write' ? send(res, 200, types['.html'], page()) : sendFile(res, pathname)
  if (req.method !== 'POST' || req.headers['x-token'] !== token) return json(res, 403, { error: 'Forbidden' })
  try {
    if (pathname === '/upload') return json(res, 200, { src: saveImage(await readBody(req, 15e6)) })
    if (pathname === '/save') {
      const file = save(JSON.parse(await readBody(req, 2e6)))
      build()
      const notes = readNotes(notesDir).map(({ file, slug, title, summary, body }) => ({ file, slug, title, summary, body }))
      return json(res, 200, { file, notes })
    }
    if (pathname === '/publish') {
      const { title } = JSON.parse(await readBody(req, 1e4))
      return json(res, 200, publish(String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80)))
    }
    json(res, 404, { error: 'Not found' })
  } catch (error) {
    json(res, 400, { error: error.message })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build()
  createServer(handle).listen(port, '127.0.0.1', () => {
    const address = 'http://127.0.0.1:' + port + '/write'
    console.log('Writing page: ' + address + '   (Ctrl+C to stop)')
    spawn('open', [address], { stdio: 'ignore' }).on('error', () => {})
  })
}
