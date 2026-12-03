// The blog editor.   Run: node write.mjs
// Opens a writing page in the browser: a title, a text space, screenshots by
// paste or drop, Save (local preview) and Publish (deploy, commit, push).
// Its second page, /comments, is where comments left on the live site are
// read, approved, answered and deleted. Its third, /master, edits the rest of
// the site: the home page's words and order, and the projects (edit, add,
// drag into another order or group).
// It only listens on this Mac, and every request that changes something must
// carry the token that is printed into the page, so no other website open in
// the browser can save or publish through it.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, readNotes, refreshPoster, slugOf } from './build.mjs'
import { checkSite, readSite, siteFile } from './content/site.mjs'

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
function publish (message) {
  const steps = [
    ['npx', ['--yes', 'wrangler@4', 'deploy']],
    ['git', ['add', 'content', 'public']],
    ['git', ['commit', '-m', message]],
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
    <a href="/master">Master</a>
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
    if (node.nodeType === 1 && /^(P|H2|H3|UL|OL|PRE|BLOCKQUOTE|IMG|FIGURE|DIV)$/.test(node.tagName)) { paragraph = null; continue }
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
  const { site } = readSite()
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
  <div class="bar"><a href="/write">Write</a><span>Comments</span><a href="/master">Master</a><span class="space"></span><button id="reload">Check again</button></div>
  <h1>Comments</h1>
  <p id="log" aria-live="polite">Asking the site.</p>
  <h2 id="waiting-head">Waiting</h2>
  <ul class="list" id="waiting"></ul>
  <h2 id="shown-head">Shown on the site</h2>
  <ul class="list" id="shown"></ul>
</main>
<script>
const token = '${token}'
const site = ${JSON.stringify(readSite().site.url)}
const $ = id => document.getElementById(id)
const log = text => { $('log').textContent = text }
const piece = (tag, text, name) => { const made = document.createElement(tag); if (text !== undefined) made.textContent = text; if (name) made.className = name; return made }
const when = at => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(at))

async function ask (action) {
  const response = await fetch('/moderate', { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify(action) })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

// What a visitor wrote goes on the page as text, never as HTML.
function entry (comment, run, visitors) {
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
  // Who wrote it, as far as the site knows. A visitor who accepted the banner has a
  // number, and with it a place, a device and what else they did on the site.
  const visitor = visitors.find(each => each.n === comment.visitor)
  const who = comment.mine ? [] : [
    visitor ? 'Visitor ' + visitor.n : 'Did not accept tracking',
    visitor && visitor.place, visitor && visitor.device, comment.email,
    visitor && visitor.liked && 'liked ' + visitor.liked.split(' ').join(', '),
    visitor && visitor.opened && 'opened ' + visitor.opened.split(' ').map(each => each.replace(':', ' x')).join(', '),
    visitor && 'first here ' + when(visitor.first),
  ].filter(Boolean)
  item.append(head, ...(who.length ? [piece('p', who.join(' · '), 'quiet')] : []), piece('p', comment.body, 'text'), row)
  return item
}

function show ({ comments, visitors = [] }) {
  const run = (action, done) => ask(action).then(result => { show(result); log(done) }).catch(error => log('Not done: ' + error.message))
  const waiting = comments.filter(comment => !comment.ok)
  const shown = comments.filter(comment => comment.ok)
  $('waiting-head').textContent = 'Waiting (' + waiting.length + ')'
  $('shown-head').textContent = 'Shown on the site (' + shown.length + ')'
  $('waiting').replaceChildren(...waiting.map(comment => entry(comment, run, visitors)))
  $('shown').replaceChildren(...shown.map(comment => entry(comment, run, visitors)))
}

const load = () => ask({ do: 'list' }).then(result => { show(result); log(result.comments.length ? '' : 'Nobody has written yet.') }).catch(error => log(error.message))
$('reload').addEventListener('click', load)
load()
</script>
</html>
`

// ---------- the master view ----------

// What the master view sent, made into the next content/site.json. Only the
// parts the view edits are taken from it, field by field; the rest of the file
// stays as it is. checkSite has the last word.
export function mergeSite (current, incoming) {
  const line = value => String(value ?? '').replace(/\s+/g, ' ').trim()
  const pairs = list => (Array.isArray(list) ? list : []).map(pair => [line(pair && pair[0]), line(pair && pair[1])]).filter(pair => pair[0] && pair[1])
  const from = (incoming && incoming.site) || {}
  const song = from.listening || {}
  const site = {
    ...current.site,
    hello: line(from.hello),
    now: line(from.now),
    listening: { title: line(song.title), artist: line(song.artist), ...(line(song.url) ? { url: line(song.url) } : {}) },
    home: (Array.isArray(from.home) ? from.home : []).map(line),
  }
  const projects = (Array.isArray(incoming && incoming.projects) ? incoming.projects : []).map(project => {
    const figure = project.figure || {}
    return {
      slug: line(project.slug),
      name: line(project.name),
      group: line(project.group),
      question: line(project.question),
      started: line(project.started),
      ...(line(project.kind) ? { kind: line(project.kind) } : {}),
      what: line(project.what),
      figure: {
        base: line(figure.base), widths: (Array.isArray(figure.widths) ? figure.widths : []).map(Number), width: Number(figure.width), height: Number(figure.height),
        ...(figure.bare ? { bare: true } : {}), alt: line(figure.alt), caption: line(figure.caption),
      },
      rows: pairs(project.rows),
      links: pairs(project.links),
    }
  })
  return checkSite({ ...current, site, projects })
}

// A stand-in card picture for a new project, in the look of the drawn logos: a
// silver ring around the project's first letter. Replace it in the master view
// with a drawn one (an SVG file) when there is one.
export const standInLogo = name => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<title>${((name.match(/[A-Za-z0-9]/) || ['?'])[0]).toUpperCase()}</title>
<defs><linearGradient id="m" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512"><stop offset="0" stop-color="#ffffff"/><stop offset="0.16" stop-color="#c4cad1"/><stop offset="0.36" stop-color="#ffffff"/><stop offset="0.5" stop-color="#a3abb5"/><stop offset="0.66" stop-color="#ffffff"/><stop offset="0.84" stop-color="#cdd2d8"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
<circle cx="256" cy="256" r="176" fill="none" stroke="url(#m)" stroke-width="14"/>
<text x="256" y="262" text-anchor="middle" dominant-baseline="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="200" fill="none" stroke="url(#m)" stroke-width="9" stroke-linejoin="round">${((name.match(/[A-Za-z0-9]/) || ['?'])[0]).toUpperCase()}</text>
</svg>
`

// Saves the content and rebuilds the pages. If the new content cannot be
// built, the file is put back as it was and the site rebuilt from that.
function saveSite (incoming) {
  const before = readFileSync(siteFile, 'utf8')
  const next = mergeSite(JSON.parse(before), incoming)
  for (const project of next.projects) {
    for (const width of project.figure.widths) {
      if (!existsSync(join(pub, 'img', project.figure.base + '-' + width + '.webp'))) throw new Error('The screenshot of "' + project.name + '" is not on this Mac. Add it again.')
    }
    const logo = join(pub, 'logos', project.slug + '.svg')
    if (!existsSync(logo)) writeFileSync(logo, standInLogo(project.name))
  }
  writeFileSync(siteFile, JSON.stringify(next, null, 2) + '\n')
  try { build() } catch (error) {
    writeFileSync(siteFile, before)
    build()
    throw error
  }
  return forMaster()
}

// A project's screenshot arrives from the page as WebP, once per width, under
// a new name each time (the live site keeps /img for a year).
function saveFigure (bytes, base, width) {
  if (!/^[a-z0-9-]{1,80}$/.test(base) || !(Number.isInteger(width) && width >= 100 && width <= 2400)) throw new Error('That picture has a broken name.')
  const isWebp = bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
  if (!isWebp) throw new Error('Pictures must arrive as WebP. Use Chrome for the master view.')
  const file = join(pub, 'img', base + '-' + width + '.webp')
  if (existsSync(file)) throw new Error('There is already a picture with that name.')
  writeFileSync(file, bytes)
}

// A drawn logo for a project's card: an SVG file with nothing in it that runs.
function saveLogo (bytes, slug) {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Unknown project.')
  const text = bytes.toString('utf8')
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(text)) throw new Error('The logo has to be an SVG file.')
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(text)) throw new Error('That SVG carries script. Export it as a plain drawing.')
  writeFileSync(join(pub, 'logos', slug + '.svg'), text)
}

const forMaster = () => { const { site, groups, projects } = readSite(); return { site, groups, projects } }

const masterPage = () => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Master | eastfra.com</title>
<link rel="stylesheet" href="/styles.css">
<style>
  .bar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; padding-block: 0.75rem; background: var(--paper); border-bottom: 1px solid var(--rule); font-weight: 600; }
  .bar .space { flex: 1; }
  button, input, select, textarea { font: inherit; color: inherit; background: none; border: 1px solid var(--rule); border-radius: 0; padding: 0.3rem 0.65rem; }
  button { cursor: pointer; }
  button:hover:not(:disabled), #publish { background: var(--mark); }
  button:disabled { opacity: 0.45; }
  h1 { margin-block: 1.5rem 0.25rem; font: 900 clamp(2rem, 5vw, 3.5rem)/1 var(--display); }
  h2 { margin-block: 2.2rem 0.75rem; font: 900 1.5rem/1 var(--display); text-transform: uppercase; }
  h3 { margin-block: 1.2rem 0.5rem; font-size: 1rem; }
  #log { min-height: 1.5em; white-space: pre-wrap; color: var(--soft); }
  .cols { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 2.5rem; align-items: start; padding-bottom: 4rem; }
  label { display: grid; gap: 0.2rem; margin-top: 0.7rem; font-size: 0.85rem; font-weight: 600; }
  label input, label select, label textarea { width: 100%; font-weight: 400; font-size: 1rem; background: color-mix(in oklab, var(--paper) 55%, white); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
  .check { display: flex; align-items: center; gap: 0.5rem; }
  .check input { width: auto; }
  .sort { display: grid; gap: 0.35rem; margin: 0; padding: 0; list-style: none; min-height: 2.6rem; }
  .sort li { display: flex; align-items: center; gap: 0.7rem; padding: 0.45rem 0.7rem; border-radius: 0.7rem; background: var(--tile); cursor: grab; }
  .sort li::before { content: "⋮⋮"; color: var(--soft); letter-spacing: -0.2em; }
  .sort li.moving { opacity: 0.4; }
  .sort li.on { outline: 3px solid var(--ink); }
  .sort img { width: 2.2rem; height: 2.2rem; border-radius: 0.5rem; background: var(--ink); }
  .sort small { display: block; color: var(--soft); }
  #editor { position: sticky; top: 4.5rem; max-height: calc(100vh - 5.5rem); overflow: auto; padding: 1.2rem 1.4rem 1.5rem; border-radius: 1.2rem; background: var(--tile); }
  #editor h2 { margin-top: 0; }
  .pics { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: 0.75rem; align-items: center; margin-top: 0.9rem; }
  .pics img { width: 100%; border-radius: 0.6rem; border: 1px solid var(--rule); }
  .pics img.logo { background: var(--ink); border: 0; }
  dialog { border: 1px solid var(--ink); background: var(--paper); color: var(--ink); width: min(32rem, 90vw); }
  dialog input { width: 100%; margin-block: 0.6rem 1rem; }
  @media (max-width: 62rem) { .cols { grid-template-columns: minmax(0, 1fr); } #editor { position: static; } }
</style>
<main class="wrap">
  <div class="bar"><a href="/write">Write</a><a href="/comments">Comments</a><span>Master</span><span class="space"></span><button id="save" disabled>Save</button><a href="/" target="_blank">Preview</a><button id="publish">Publish</button></div>
  <h1>Master</h1>
  <p id="log" aria-live="polite">Change anything, drag things into another order, then Save. Nothing is live until you press Publish.</p>
  <div class="cols">
    <div>
      <h2>Home page</h2>
      <label>Greeting<input id="hello"></label>
      <label>Currently working on<input id="now"></label>
      <div class="two"><label>Music on repeat: the piece<input id="song"></label><label>By<input id="artist"></label></div>
      <label>Music on repeat: link (a YouTube video puts its picture on the record; empty = a YouTube Music search for the piece)<input id="songurl" placeholder="https://"></label>
      <h3>Order under the greeting (drag)</h3>
      <ol class="sort" id="home" data-kind="home"></ol>
      <h2>Projects</h2>
      <p class="quiet">Drag a project up or down, or into the other group. Click one to edit it.</p>
      <div id="groups"></div>
      <p><button id="add" type="button">Add a project</button></p>
    </div>
    <form id="editor" hidden>
      <h2 id="p-title"></h2>
      <label>Name<input id="p-name"></label>
      <label>The question on its card<input id="p-question"></label>
      <label>What it is, in one sentence<input id="p-what"></label>
      <div class="two"><label>Started<input id="p-started" type="month"></label><label>Kind (optional, replaces "Started")<input id="p-kind" placeholder="Team project"></label></div>
      <label>You give it<input id="p-give"></label>
      <label>You get<input id="p-get"></label>
      <label>My part (optional)<input id="p-part"></label>
      <label>Built with (commas between them)<input id="p-built"></label>
      <label>Links, one per line: Label | https://address<textarea id="p-links" rows="2"></textarea></label>
      <div class="pics"><img id="p-shot" alt=""><div><button id="p-shot-pick" type="button">Change the screenshot</button><input id="p-shot-file" type="file" accept="image/*" hidden></div></div>
      <label>What the screenshot shows, for people who cannot see it<textarea id="p-alt" rows="2"></textarea></label>
      <label>Caption under the screenshot<input id="p-caption"></label>
      <label class="check"><input id="p-bare" type="checkbox">The screenshot has its own edge (no border around it)</label>
      <div class="pics"><img class="logo" id="p-logo" alt=""><div><button id="p-logo-pick" type="button">Change the logo (SVG)</button><input id="p-logo-file" type="file" accept=".svg,image/svg+xml" hidden><p class="quiet">A new project gets a ring with its first letter until a logo is drawn.</p></div></div>
    </form>
  </div>
</main>
<dialog id="ask"><form method="dialog"><label><span id="ask-label"></span><input id="ask-input"></label><button value="ok">OK</button> <button value="">Cancel</button></form></dialog>
<script>
const token = '${token}'
let data = ${JSON.stringify(forMaster()).replace(/</g, '\\u003c')}
const TILES = { github: 'GitHub activity', listening: 'Music on repeat', working: 'Currently working on', blog: 'Blog' }
const $ = id => document.getElementById(id)
const log = text => { $('log').textContent = text }
const piece = (tag, text, name) => { const made = document.createElement(tag); if (text !== undefined) made.textContent = text; if (name) made.className = name; return made }
let current = null   // the project in the form
let saved = ''       // what was last saved, to know whether Save has anything to do

async function post (path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'x-token': token }, body })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

// ---------- the page from the data ----------
const groupName = key => (data.groups.find(group => group[0] === key) || [key, key])[1]
function projectRow (project) {
  const item = piece('li')
  item.draggable = true
  item.dataset.slug = project.slug
  const logo = piece('img')
  logo.src = '/logos/' + project.slug + '.svg'
  logo.alt = ''
  const words = piece('span', project.name)
  words.append(piece('small', project.question))
  item.append(logo, words)
  item.addEventListener('click', () => edit(project))
  return item
}
function draw () {
  $('hello').value = data.site.hello
  $('now').value = data.site.now
  $('song').value = data.site.listening.title
  $('artist').value = data.site.listening.artist
  $('songurl').value = data.site.listening.url || ''
  $('home').replaceChildren(...data.site.home.map(key => { const item = piece('li', TILES[key] || groupName(key)); item.draggable = true; item.dataset.key = key; return item }))
  $('groups').replaceChildren(...data.groups.flatMap(([key, label]) => {
    const list = piece('ol', undefined, 'sort')
    list.dataset.kind = 'projects'
    list.dataset.group = key
    list.append(...data.projects.filter(project => project.group === key).map(projectRow))
    return [piece('h3', label), list]
  }))
  mark()
}
const mark = () => document.querySelectorAll('[data-slug]').forEach(item => item.classList.toggle('on', Boolean(current) && item.dataset.slug === current.slug))

// ---------- the data from the page ----------
const rowOf = (project, label) => (project.rows.find(row => row[0] === label) || ['', ''])[1]
function collect () {
  data.site.hello = $('hello').value
  data.site.now = $('now').value
  data.site.listening = { title: $('song').value, artist: $('artist').value, url: $('songurl').value.trim() }
  data.site.home = [...$('home').children].map(item => item.dataset.key)
  // The order and group of every project is where its row now sits.
  const bySlug = new Map(data.projects.map(project => [project.slug, project]))
  data.projects = [...document.querySelectorAll('[data-kind=projects]')].flatMap(list =>
    [...list.children].map(item => Object.assign(bySlug.get(item.dataset.slug), { group: list.dataset.group })))
  if (current) {
    const known = ['You give it', 'You get', 'My part', 'Built with']
    Object.assign(current, { name: $('p-name').value, question: $('p-question').value, what: $('p-what').value, started: $('p-started').value, kind: $('p-kind').value })
    current.rows = [['You give it', $('p-give').value], ['You get', $('p-get').value], ['My part', $('p-part').value], ...current.rows.filter(row => !known.includes(row[0])), ['Built with', $('p-built').value]]
    current.links = $('p-links').value.split('\\n').map(line => line.split('|').map(part => part.trim())).filter(parts => parts.length === 2)
    if (current.figure) Object.assign(current.figure, { alt: $('p-alt').value, caption: $('p-caption').value, bare: $('p-bare').checked })
  }
  return JSON.stringify({ site: data.site, projects: data.projects })
}
const touched = () => { $('save').disabled = collect() === saved }

// ---------- one project in the form ----------
function edit (project) {
  collect()
  current = project
  $('editor').hidden = false
  $('p-title').textContent = project.name || 'New project'
  $('p-name').value = project.name
  $('p-question').value = project.question
  $('p-what').value = project.what
  $('p-started').value = project.started
  $('p-kind').value = project.kind || ''
  $('p-give').value = rowOf(project, 'You give it')
  $('p-get').value = rowOf(project, 'You get')
  $('p-part').value = rowOf(project, 'My part')
  $('p-built').value = rowOf(project, 'Built with')
  $('p-links').value = project.links.map(link => link.join(' | ')).join('\\n')
  const figure = project.figure
  $('p-shot').src = figure ? '/img/' + figure.base + '-' + figure.widths[0] + '.webp' : ''
  $('p-alt').value = figure ? figure.alt : ''
  $('p-caption').value = figure ? figure.caption : ''
  $('p-bare').checked = Boolean(figure && figure.bare)
  $('p-logo').src = '/logos/' + project.slug + '.svg?' + Date.now()
  mark()
}

// A small question box (the page never uses the browser's own pop-ups).
function ask (label, value = '') {
  $('ask-label').textContent = label
  $('ask-input').value = value
  $('ask').showModal()
  return new Promise(done => { $('ask').onclose = () => done($('ask').returnValue === 'ok' ? $('ask-input').value.trim() : null) })
}

$('add').addEventListener('click', async () => {
  const name = await ask('What is the project called?')
  if (!name) return
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  if (!slug) return log('The name needs some English letters or digits; the page address is made from it.')
  if (data.projects.some(project => project.slug === slug)) return log('There is already a project with that name.')
  collect()
  const project = { slug, name, group: data.groups[0][0], question: '', started: new Date().toLocaleDateString('en-CA').slice(0, 7), what: '', figure: null, rows: [], links: [] }
  data.projects.push(project)
  draw()
  edit(project)
  touched()
  log('Fill in the form and add a screenshot, then Save. The page address will be /projects/' + slug + '/.')
})

// A screenshot is redrawn in the browser at two widths and stored as WebP:
// small to load, and nothing of the original file comes along.
$('p-shot-pick').addEventListener('click', () => $('p-shot-file').click())
$('p-shot-file').addEventListener('change', async () => {
  const file = $('p-shot-file').files[0]
  $('p-shot-file').value = ''
  if (!file || !current) return
  try {
    const picture = await createImageBitmap(file)
    const full = Math.min(1600, picture.width)
    const widths = full > 800 ? [800, full] : [full]
    const base = current.slug + '-' + [...crypto.getRandomValues(new Uint8Array(3))].map(byte => byte.toString(16).padStart(2, '0')).join('')
    for (const width of widths) {
      const canvas = Object.assign(document.createElement('canvas'), { width, height: Math.round(picture.height * width / picture.width) })
      canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height)
      await post('/master/figure?base=' + base + '&width=' + width, await new Promise(done => canvas.toBlob(done, 'image/webp', 0.9)))
    }
    collect()
    current.figure = { base, widths, width: full, height: Math.round(picture.height * full / picture.width), alt: $('p-alt').value, caption: $('p-caption').value, bare: $('p-bare').checked }
    $('p-shot').src = '/img/' + base + '-' + widths[0] + '.webp'
    touched()
    log('Screenshot added. Describe it in the two fields under it, then Save.')
  } catch (error) { log('Screenshot not added: ' + error.message) }
})
$('p-logo-pick').addEventListener('click', () => $('p-logo-file').click())
$('p-logo-file').addEventListener('change', async () => {
  const file = $('p-logo-file').files[0]
  $('p-logo-file').value = ''
  if (!file || !current) return
  try {
    await post('/master/logo?slug=' + current.slug, file)
    $('p-logo').src = '/logos/' + current.slug + '.svg?' + Date.now()
    draw()
    log('Logo replaced.')
  } catch (error) { log('Logo not replaced: ' + error.message) }
})

// ---------- dragging ----------
// A row can be dropped anywhere in a list of its own kind: projects into
// either group, home sections among themselves.
let dragged = null
document.addEventListener('dragstart', event => {
  const item = event.target.closest && event.target.closest('.sort > li')
  if (!item) return
  dragged = item
  event.dataTransfer.effectAllowed = 'move'
  item.classList.add('moving')
})
document.addEventListener('dragover', event => {
  const list = event.target.closest && event.target.closest('.sort')
  if (!dragged || !list || list.dataset.kind !== dragged.parentElement.dataset.kind) return
  event.preventDefault()
  const next = [...list.children].find(item => item !== dragged && event.clientY < item.getBoundingClientRect().top + item.offsetHeight / 2)
  list.insertBefore(dragged, next || null)
})
document.addEventListener('dragend', () => {
  if (dragged) dragged.classList.remove('moving')
  dragged = null
  touched()
})

// ---------- save and publish ----------
async function save () {
  data = await post('/master/save', collect())
  const slug = current && current.slug
  current = null
  draw()
  saved = collect()
  if (slug) edit(data.projects.find(project => project.slug === slug))
  saved = collect()
  touched()
  log('Saved. Preview shows it as it will look. It is not live until you press Publish.')
}
document.addEventListener('input', touched)
$('save').addEventListener('click', () => save().catch(error => log('Not saved: ' + error.message)))
$('publish').addEventListener('click', async () => {
  try {
    if (collect() !== saved) await save()
    log('Publishing. This takes about half a minute.')
    $('publish').disabled = true
    log((await post('/publish', JSON.stringify({ master: true }))).log)
  } catch (error) { log('Not published: ' + error.message) }
  $('publish').disabled = false
})
addEventListener('beforeunload', event => { if (collect() !== saved) event.preventDefault() })
draw()
saved = collect()
// /master#gainz opens with that project in the form.
const asked = data.projects.find(project => project.slug === location.hash.slice(1))
if (asked) { edit(asked); saved = collect() }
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
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'GET') {
    if (pathname === '/write') return send(res, 200, types['.html'], page())
    if (pathname === '/comments') return send(res, 200, types['.html'], commentsPage())
    if (pathname === '/master') return send(res, 200, types['.html'], masterPage())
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
    if (pathname === '/master/save') {
      const saved = saveSite(JSON.parse(await readBody(req, 2e6)))
      if (await refreshPoster()) build() // a new song link: fetch its picture for the record, then show it
      return json(res, 200, saved)
    }
    if (pathname === '/master/figure') {
      saveFigure(await readBody(req, 15e6), searchParams.get('base') || '', Number(searchParams.get('width')))
      return json(res, 200, { ok: true })
    }
    if (pathname === '/master/logo') {
      saveLogo(await readBody(req, 3e5), searchParams.get('slug') || '')
      return json(res, 200, { ok: true })
    }
    if (pathname === '/publish') {
      const { title, master } = JSON.parse(await readBody(req, 1e4))
      if (master) return json(res, 200, publish('Site: changes from the master view'))
      return json(res, 200, publish('Blog: ' + (String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'update')))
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
