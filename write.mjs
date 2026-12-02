// The blog editor.   Run: node write.mjs
// Opens a writing page in the browser: a title, a text space, screenshots by
// paste or drop, Save (local preview) and Publish (deploy, commit, push).
// Its second page, /comments, is where comments left on the live site are
// read, approved, answered and deleted.
// It only listens on this Mac, and every request that changes something must
// carry the token that is printed into the page, so no other website open in
// the browser can save or publish through it.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, readNotes, slugOf } from './build.mjs'
import { site } from './content/site.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const pub = join(root, 'public')
const notesDir = join(root, 'content', 'notes')
const port = Number(process.env.PORT) || 4173
const token = randomBytes(24).toString('hex')

// ---------- a post as a file ----------

export { slugOf }

// The exact text of a note file. build.mjs reads this format back.
export function noteText ({ title, summary, tags, edited, body }) {
  const head = ['title: ' + title, summary && 'summary: ' + summary, tags && 'tags: ' + tags, edited && 'edited: ' + edited].filter(Boolean)
  return '<!--\n' + head.join('\n') + '\n-->\n' + body.trim() + '\n'
}

// A post counts as published once it is in the last git commit. Saving a
// published post again is an edit, and that is what puts "Edited" on the page.
const isPublished = file =>
  spawnSync('git', ['cat-file', '-e', 'HEAD:content/notes/' + file], { cwd: root }).status === 0

const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

export function save ({ file = '', title = '', summary = '', tags = '', body = '' }, { dir = notesDir, published = isPublished, date = today() } = {}) {
  const oneLine = text => String(text).replace(/\s+/g, ' ').trim()
  title = oneLine(title)
  summary = oneLine(summary)
  // Tags are typed with commas between them and saved the same way, without empty or repeated ones.
  tags = [...new Set(oneLine(tags).split(',').map(tag => tag.trim()).filter(Boolean))]
  if (!title) throw new Error('The post needs a title.')
  if ((title + summary + tags.join()).includes('-->')) throw new Error('The title, summary and tags cannot contain "-->".')
  for (const tag of tags) if (!slugOf(tag)) throw new Error('The tag "' + tag + '" needs some English letters or digits; its page address is made from it.')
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
  writeFileSync(join(dir, file), noteText({ title, summary, tags: tags.join(', '), body, edited: published(file) ? date : '' }))
  return file
}

// What the writing page needs of every post.
const forEditor = () => readNotes(notesDir).map(({ file, slug, title, summary, tags, body }) => ({ file, slug, title, summary, tags: tags.join(', '), body }))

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
    <a href="/comments">Comments</a>
    <button id="publish">Publish</button>
  </div>
  <input class="field" id="title" placeholder="Title" aria-label="Title">
  <input class="field" id="summary" placeholder="One sentence for search results (optional)" aria-label="Summary">
  <input class="field" id="tags" placeholder="Tags, with commas between them (optional)" aria-label="Tags">
  <div class="prose" id="body" contenteditable="true" aria-label="Post text"></div>
  <pre id="log" aria-live="polite"></pre>
</main>
<dialog id="ask"><form method="dialog"><label><span id="ask-label"></span><input id="ask-input"></label><button value="ok">OK</button> <button value="">Cancel</button></form></dialog>
<script>
const token = '${token}'
let notes = ${JSON.stringify(forEditor()).replace(/</g, '\\u003c')}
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
const state = () => JSON.stringify([$('title').value, $('summary').value, $('tags').value, clean()])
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
  const note = notes.find(note => note.file === name) || { file: '', title: '', summary: '', tags: '', body: '' }
  file = note.file
  $('title').value = note.title
  $('summary').value = note.summary
  $('tags').value = note.tags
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
  const result = await post('/save', JSON.stringify({ file, title: $('title').value, summary: $('summary').value, tags: $('tags').value, body: clean() }))
  notes = result.notes
  file = result.file
  $('tags').value = notes.find(note => note.file === file).tags // as saved: tidied, repeats dropped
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

// ---------- comments ----------

// Comments are kept by the live site (src/blog.js), which lets nobody approve
// or delete them without a key. This Mac's copy of the key is in the macOS
// Keychain, never in a file here. To set it up, once (the same key goes to the
// site as a secret):
//   KEY=$(openssl rand -hex 32)
//   security add-generic-password -U -a "$USER" -s eastfra-blog-admin -w "$KEY"
//   printf '%s' "$KEY" | npx --yes wrangler@4 secret put BLOG_ADMIN_KEY
//   unset KEY
function adminKey () {
  if (process.env.BLOG_ADMIN_KEY) return process.env.BLOG_ADMIN_KEY // for trying things against a local copy of the site
  const found = spawnSync('security', ['find-generic-password', '-s', 'eastfra-blog-admin', '-w'], { encoding: 'utf8' })
  if (found.status !== 0 || !found.stdout.trim()) throw new Error('This Mac has no key for comments yet. The four lines that set it up are in write.mjs, above adminKey.')
  return found.stdout.trim()
}

// Sends one request to the site: list, approve, delete or reply.
async function moderate ({ do: what, id, body }) {
  if (!['list', 'approve', 'delete', 'reply'].includes(what)) throw new Error('Unknown request.')
  const address = (process.env.BLOG_SITE || site.url) + '/api/admin'
  const reply = await fetch(address, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + adminKey(), 'content-type': 'application/json' },
    body: JSON.stringify({ do: what, id, body, name: site.name }),
    signal: AbortSignal.timeout(15000),
  })
  const answer = await reply.json().catch(() => ({}))
  if (reply.status === 403) throw new Error('The site did not accept this Mac\'s key. Is BLOG_ADMIN_KEY set on the site, and is it the same key?')
  if (!reply.ok) throw new Error(answer.error || 'The site answered ' + reply.status + '.')
  return answer
}

const commentsPage = () => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comments | eastfra.com</title>
<link rel="stylesheet" href="/styles.css">
<style>
  .bar { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 1rem; padding-block: 0.75rem; background: var(--paper); border-bottom: 1px solid var(--rule); font-weight: 600; }
  .bar .space { flex: 1; }
  button, textarea { font: inherit; color: inherit; background: none; border: 1px solid var(--rule); border-radius: 0; padding: 0.3rem 0.65rem; }
  button:hover:not(:disabled) { background: var(--mark); }
  h1 { margin-block: 1.5rem 0.5rem; font: 900 clamp(2rem, 5vw, 3.5rem)/1 var(--display); }
  h2 { margin-block: 2rem 0.75rem; font-size: 1.25rem; }
  .list { display: grid; gap: 0.75rem; max-width: 46rem; }
  .list li { padding: 1rem 1.2rem; border-radius: 1rem; background: var(--tile); }
  .list p + p { margin-top: 0.4rem; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .under { margin-left: 2rem; }
  .row { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.75rem; }
  textarea { display: block; width: 100%; margin-top: 0.75rem; }
  #log { min-height: 1.5em; color: var(--soft); }
</style>
<main class="wrap">
  <div class="bar"><a href="/write">Write</a><span>Comments</span><span class="space"></span><button id="reload">Check again</button></div>
  <h1>Comments</h1>
  <p id="log" aria-live="polite">Asking the site.</p>
  <h2 id="waiting-head">Waiting</h2>
  <ul class="list" id="waiting"></ul>
  <h2 id="shown-head">Shown on the site</h2>
  <ul class="list" id="shown"></ul>
</main>
<script>
const token = '${token}'
const site = ${JSON.stringify(site.url)}
const $ = id => document.getElementById(id)
const log = text => { $('log').textContent = text }
const piece = (tag, text, name) => { const made = document.createElement(tag); if (text !== undefined) made.textContent = text; if (name) made.className = name; return made }
const when = at => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(at))

async function ask (action) {
  const response = await fetch('/moderate', { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify(action) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result.comments
}

// What a visitor wrote goes on the page as text, never as HTML.
function entry (comment, run) {
  const item = piece('li', undefined, comment.parent ? 'under' : '')
  const head = piece('p')
  const post = piece('a', comment.post)
  post.href = site + '/notes/' + comment.post + '/'
  post.target = '_blank'
  head.append(piece('b', comment.name + (comment.mine ? ' (you)' : '')), ' on ', post, ', ' + when(comment.at) + (comment.parent ? ', an answer' : ''))
  const row = piece('div', undefined, 'row')
  const button = (label, work) => { const made = piece('button', label); made.addEventListener('click', () => work(made)); row.append(made) }
  if (!comment.ok) button('Approve', () => run({ do: 'approve', id: comment.id }, 'Approved. It is on the site now.'))
  button('Reply', made => {
    const box = piece('textarea')
    box.rows = 3
    box.placeholder = 'Your answer, shown under this comment as the author.' + (comment.ok ? '' : ' Sending it also approves the comment.')
    made.replaceWith(box)
    button('Send answer', () => box.value.trim() && run({ do: 'reply', id: comment.id, body: box.value }, 'Answered.'))
    box.focus()
  })
  // Deleting cannot be undone, so it takes two clicks.
  button('Delete', made => {
    if (made.dataset.sure) return run({ do: 'delete', id: comment.id }, 'Deleted.')
    made.dataset.sure = '1'
    made.textContent = comment.parent ? 'Delete for good?' : 'Delete it and its answers for good?'
  })
  item.append(head, piece('p', comment.body, 'text'), row)
  return item
}

function show (comments) {
  const run = (action, done) => ask(action).then(list => { show(list); log(done) }).catch(error => log('Not done: ' + error.message))
  const waiting = comments.filter(comment => !comment.ok)
  const shown = comments.filter(comment => comment.ok)
  $('waiting-head').textContent = 'Waiting (' + waiting.length + ')'
  $('shown-head').textContent = 'Shown on the site (' + shown.length + ')'
  $('waiting').replaceChildren(...waiting.map(comment => entry(comment, run)))
  $('shown').replaceChildren(...shown.map(comment => entry(comment, run)))
}

const load = () => ask({ do: 'list' }).then(list => { show(list); log(list.length ? '' : 'Nobody has written yet.') }).catch(error => log(error.message))
$('reload').addEventListener('click', load)
load()
</script>
</html>
`

// ---------- the server ----------

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' }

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
  if (req.method === 'GET') {
    if (pathname === '/write') return send(res, 200, types['.html'], page())
    if (pathname === '/comments') return send(res, 200, types['.html'], commentsPage())
    return sendFile(res, pathname)
  }
  if (req.method !== 'POST' || req.headers['x-token'] !== token) return json(res, 403, { error: 'Forbidden' })
  try {
    if (pathname === '/upload') return json(res, 200, { src: saveImage(await readBody(req, 15e6)) })
    if (pathname === '/save') {
      const file = save(JSON.parse(await readBody(req, 2e6)))
      build()
      return json(res, 200, { file, notes: forEditor() })
    }
    if (pathname === '/publish') {
      const { title } = JSON.parse(await readBody(req, 1e4))
      return json(res, 200, publish(String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80)))
    }
    if (pathname === '/moderate') return json(res, 200, await moderate(JSON.parse(await readBody(req, 1e4))))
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
