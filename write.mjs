// The blog editor.   Run: node write.mjs
// Opens a writing page in the browser: a title, a text space, screenshots by
// paste or drop, Save (local preview) and Publish (deploy, commit, push).
// Its second page, /comments, is where comments left on the live site are
// read, approved, answered and deleted. Its third, /master, edits the rest of
// the site on the real pages: click a block to change its words in the panel
// beside it, drag a block, a project's card or a line of a project to move it.
// It only listens on this Mac, and every request that changes something must
// carry the token that is printed into the page, so no other website open in
// the browser can save or publish through it.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as buildSite, readNotes, refreshPoster, slugOf } from './build.mjs'
import { checkSite, readSite, siteFile } from './content/site.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const pub = join(root, 'public')
const notesDir = join(root, 'content', 'notes')
// A draft is a post file in content/drafts/. Git ignores that folder and the
// live build never reads it, so no deploy or push can publish a draft.
const draftsDir = join(root, 'content', 'drafts')
const previewDir = join(root, '.preview')
const port = Number(process.env.PORT) || 4173
const token = randomBytes(24).toString('hex')

// Two copies of the site: public/ is what gets deployed, .preview/ is what
// this editor shows, and only that one has the drafts in it.
// ponytail: pages of drafts that are gone stay in .preview/ (this Mac only).
// A draft's pictures go to public/img like any other and are deployed, unlinked.
const build = () => { buildSite(); buildSite({ out: previewDir, draftsDir }) }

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

export function save ({ file = '', title = '', summary = '', tags = '', body = '', draft = false }, { dir = notesDir, drafts = draftsDir, published = isPublished, date = today() } = {}) {
  const oneLine = text => String(text).replace(/\s+/g, ' ').trim()
  title = oneLine(title)
  summary = oneLine(summary)
  // Tags are typed with commas between them and saved the same way, without empty or repeated ones.
  tags = [...new Set(oneLine(tags).split(',').map(tag => tag.trim()).filter(Boolean))]
  if (!title) throw new Error('The post needs a title.')
  if ((title + summary + tags.join()).includes('-->')) throw new Error('The title, summary and tags cannot contain "-->".')
  for (const tag of tags) if (!slugOf(tag)) throw new Error('The tag "' + tag + '" needs some English letters or digits; its page address is made from it.')
  if (!/<img[^>]*\ssrc="/.test(body)) throw new Error('Every post needs a screenshot. Paste or drop one into the text.')
  const inside = folder => existsSync(join(folder, file))
  if (file) {
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.html$/.test(file) || !(inside(dir) || inside(drafts))) throw new Error('Unknown post: ' + file)
    if (draft && inside(dir)) throw new Error('This post is already out of drafts.')
    if (!draft && inside(drafts)) {
      // A draft that stops being one moves in with the posts, dated the day it does.
      const fresh = date + file.slice(10)
      if (existsSync(join(dir, fresh))) throw new Error('There is already a post from today with this address.')
      mkdirSync(dir, { recursive: true })
      renameSync(join(drafts, file), join(dir, fresh))
      file = fresh
    }
  } else {
    const slug = slugOf(title)
    if (!slug) throw new Error('The title needs some English letters or digits; the page address is made from it.')
    file = date + '-' + slug + '.html'
    if (inside(dir) || inside(drafts)) throw new Error('There is already a post from today with this title.')
  }
  const folder = draft ? drafts : dir
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, file), noteText({ title, summary, tags: tags.join(', '), body, edited: !draft && published(file) ? date : '' }))
  return file
}

// What the writing page needs of every post, drafts first.
const forEditor = () => [[draftsDir, true], [notesDir, false]].flatMap(([dir, draft]) =>
  readNotes(dir).map(({ file, slug, title, summary, tags, body }) => ({ file, slug, title, summary, tags: tags.join(', '), body, draft })))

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
    <label><input type="checkbox" id="draft"> Draft</label>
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
const state = () => JSON.stringify([$('title').value, $('summary').value, $('tags').value, clean(), $('draft').checked])
const dirty = () => state() !== loaded
function refresh () {
  $('save').disabled = !dirty()
  const note = notes.find(note => note.file === file)
  $('view').hidden = !note
  if (note) $('view').href = '/notes/' + note.slug + '/'
}
function list () {
  $('pick').replaceChildren(new Option('New post', ''), ...notes.map(note => new Option((note.draft ? 'Draft: ' : '') + note.title, note.file)))
  $('pick').value = file
}
// A draft can become a post, but a post does not go back to being a draft.
const setDraft = note => { $('draft').checked = !!note.draft; $('draft').disabled = !!note.file && !note.draft }
function show (name) {
  const note = notes.find(note => note.file === name) || { file: '', title: '', summary: '', tags: '', body: '' }
  file = note.file
  setDraft(note)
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
  const result = await post('/save', JSON.stringify({ file, title: $('title').value, summary: $('summary').value, tags: $('tags').value, body: clean(), draft: $('draft').checked }))
  notes = result.notes
  file = result.file
  const note = notes.find(note => note.file === file)
  $('tags').value = note.tags // as saved: tidied, repeats dropped
  setDraft(note)
  loaded = state()
  list()
  refresh()
  log(note.draft
    ? 'Saved as a draft. Preview shows it on this Mac only. Publish leaves it out until you untick Draft.'
    : 'Saved. Preview shows it as it will look. It is not live until you press Publish.')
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
  if ($('draft').checked) return log('This post is a draft. Untick Draft first, then press Publish.')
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
  // A tile's size: kept when one is chosen, gone when it is set back to its own.
  const sizes = Object.fromEntries(Object.entries(from.sizes || {}).map(([key, size]) => [line(key), line(size)]).filter(([, size]) => size))
  if (Object.keys(sizes).length) site.sizes = sizes
  else delete site.sizes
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
  body { overflow: hidden; }
  .app { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100vh; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.6rem 1rem; border-bottom: 1px solid var(--rule); font-weight: 600; }
  .bar .space { flex: 1; }
  button, input, select, textarea { font: inherit; color: inherit; background: none; border: 1px solid var(--rule); border-radius: 0; padding: 0.3rem 0.65rem; }
  button { cursor: pointer; }
  button:hover:not(:disabled), #publish, .sizes [aria-pressed="true"] { background: var(--mark); }
  button:disabled { opacity: 0.45; }
  /* The page on the left is the real one, as built. Narrower than a desk screen, it is shown smaller rather than in its phone layout. */
  .work { display: grid; grid-template-columns: minmax(0, 1fr) 23rem; min-height: 0; }
  #stage-box { position: relative; overflow: hidden; background: var(--tile); }
  #stage { display: block; border: 0; transform-origin: 0 0; }
  #panel { overflow: auto; padding: 1rem 1.2rem 3rem; border-left: 1px solid var(--rule); }
  #panel h2 { margin-block: 0.4rem 0.6rem; font: 900 1.5rem/1 var(--display); text-transform: uppercase; overflow-wrap: anywhere; }
  #log { min-height: 3em; white-space: pre-wrap; font-size: 0.85rem; color: var(--soft); }
  label { display: grid; gap: 0.2rem; margin-top: 0.7rem; font-size: 0.85rem; font-weight: 600; }
  label input, label select, label textarea { width: 100%; font-weight: 400; font-size: 1rem; background: color-mix(in oklab, var(--paper) 55%, white); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
  .check { display: flex; align-items: center; gap: 0.5rem; }
  .check input { width: auto; }
  .sizes { display: flex; gap: 0.35rem; margin-top: 0.3rem; }
  .sizes button { flex: 1; }
  .pics { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: 0.75rem; align-items: center; margin-top: 0.9rem; }
  .pics img { width: 100%; border-radius: 0.6rem; border: 1px solid var(--rule); }
  .pics img.logo { background: var(--ink); border: 0; }
  dialog { border: 1px solid var(--ink); background: var(--paper); color: var(--ink); width: min(32rem, 90vw); }
  dialog input { width: 100%; margin-block: 0.6rem 1rem; }
</style>
<div class="app">
  <div class="bar"><a href="/write">Write</a><a href="/comments">Comments</a><span>Master</span><select id="where" aria-label="The page shown"></select><button id="add" type="button">Add a project</button><span class="space"></span><button id="save" disabled>Save</button><a href="/" target="_blank">Preview</a><button id="publish">Publish</button></div>
  <div class="work">
    <div id="stage-box"><iframe id="stage" src="/" title="The page being edited"></iframe></div>
    <div id="panel">
      <p id="log" aria-live="polite">Click a block on the page to edit it. Drag a block to move it. Every change is saved on this Mac and shown on the page. Nothing is live until you press Publish.</p>
      <h2 id="panel-title">Master</h2>
      <div data-for="hello"><label>Greeting<input id="hello"></label></div>
      <div data-for="working"><label>Currently working on<input id="now"></label></div>
      <div data-for="listening">
        <div class="two"><label>The piece<input id="song"></label><label>By<input id="artist"></label></div>
        <label>Link (a YouTube video puts its picture on the record; empty = a YouTube Music search for the piece)<input id="songurl" placeholder="https://"></label>
      </div>
      <p class="quiet" data-for="github">Drawn from your GitHub activity each time the site is built.</p>
      <p class="quiet" data-for="blog">The three newest posts. Posts are written and changed on the <a href="/write">Write</a> page.</p>
      <p class="quiet" data-for="group">Drag a card to another place in the group, or into the other group. Click a card to edit the project.</p>
      <div data-for="github listening working"><label>Size on a wide screen</label><div class="sizes" id="size"><button type="button" data-size="">Its own</button><button type="button" data-size="S">S</button><button type="button" data-size="M">M</button><button type="button" data-size="L">L</button></div><p class="quiet">Tiles in a row always fill the row, so a size is how much of it a tile asks for.</p></div>
      <form id="editor" data-for="project">
        <p><button id="p-open" type="button">Open its page</button></p>
        <label>Name<input id="p-name"></label>
        <label>The question on its card<input id="p-question"></label>
        <label>What it is, in one sentence<input id="p-what"></label>
        <div class="two"><label>Started<input id="p-started" type="month"></label><label>Kind (optional, replaces "Started")<input id="p-kind" placeholder="Team project"></label></div>
        <label>You give it<input id="p-give"></label>
        <label>You get<input id="p-get"></label>
        <label>My part (optional)<input id="p-part"></label>
        <label>Built with (commas between them)<input id="p-built"></label>
        <p class="quiet">On the project's page, drag these lines into another order.</p>
        <label>Links, one per line: Label | https://address<textarea id="p-links" rows="2"></textarea></label>
        <div class="pics"><img id="p-shot" alt=""><div><button id="p-shot-pick" type="button">Change the screenshot</button><input id="p-shot-file" type="file" accept="image/*" hidden></div></div>
        <label>What the screenshot shows, for people who cannot see it<textarea id="p-alt" rows="2"></textarea></label>
        <label>Caption under the screenshot<input id="p-caption"></label>
        <label class="check"><input id="p-bare" type="checkbox">The screenshot has its own edge (no border around it)</label>
        <div class="pics"><img class="logo" id="p-logo" alt=""><div><button id="p-logo-pick" type="button">Change the logo (SVG)</button><input id="p-logo-file" type="file" accept=".svg,image/svg+xml" hidden><p class="quiet">A new project gets a ring with its first letter until a logo is drawn.</p></div></div>
      </form>
    </div>
  </div>
</div>
<dialog id="ask"><form method="dialog"><label><span id="ask-label"></span><input id="ask-input"></label><button value="ok">OK</button> <button value="">Cancel</button></form></dialog>
<script>
const token = '${token}'
let data = ${JSON.stringify(forMaster()).replace(/</g, '\\u003c')}
const TILES = { hello: 'Greeting', github: 'GitHub activity', listening: 'Music on repeat', working: 'Currently working on', blog: 'Blog' }
const $ = id => document.getElementById(id)
const log = text => { $('log').textContent = text }
const piece = (tag, text, name) => { const made = document.createElement(tag); if (text !== undefined) made.textContent = text; if (name) made.className = name; return made }
const stage = $('stage')
let current = null   // the project in the panel
let picked = null    // or the block in the panel: 'hello', a tile, 'blog' or a group's key
let saved = ''       // what was last saved, to know whether Save has anything to do
let where = '/'      // the page on the stage
let keep = 0         // how far down the stage was, to come back to the same place
const built = new Set(data.projects.map(project => project.slug)) // projects that have a page

async function post (path, body) {
  const response = await fetch(path, { method: 'POST', headers: { 'x-token': token }, body })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

// ---------- the panel from the data ----------
const groupOf = key => data.groups.find(group => group[0] === key)
function draw () {
  $('hello').value = data.site.hello
  $('now').value = data.site.now
  $('song').value = data.site.listening.title
  $('artist').value = data.site.listening.artist
  $('songurl').value = data.site.listening.url || ''
  const pages = [['/', 'Home page'], ['/projects/', 'Projects page'], ...data.projects.filter(project => built.has(project.slug)).map(project => ['/projects/' + project.slug + '/', 'Project: ' + project.name])]
  $('where').replaceChildren(...pages.map(([path, label]) => { const option = piece('option', label); option.value = path; return option }))
  $('where').value = where
  panel()
}
// Shows the part of the panel that belongs to what was clicked, and rings it on the page.
function panel () {
  const which = current ? 'project' : groupOf(picked) ? 'group' : picked || 'none'
  for (const part of document.querySelectorAll('[data-for]')) part.hidden = !part.dataset.for.split(' ').includes(which)
  $('panel-title').textContent = current ? current.name || 'New project' : groupOf(picked) ? groupOf(picked)[1] : TILES[picked] || 'Master'
  const size = (data.site.sizes || {})[picked] || ''
  for (const button of $('size').children) button.setAttribute('aria-pressed', String(button.dataset.size === size))
  if (current) $('p-open').hidden = !built.has(current.slug) || where === '/projects/' + current.slug + '/'
  mark()
}
function mark () {
  const page = stage.contentDocument
  if (!page) return
  for (const on of page.querySelectorAll('.m-on')) on.classList.remove('m-on')
  const on = current ? page.querySelector('[data-project="' + current.slug + '"]') : picked ? page.querySelector('[data-block="' + picked + '"]') : null
  if (on) on.classList.add('m-on')
}

// ---------- the data from the panel ----------
const rowOf = (project, label) => (project.rows.find(row => row[0] === label) || ['', ''])[1]
function collect () {
  data.site.hello = $('hello').value
  data.site.now = $('now').value
  data.site.listening = { title: $('song').value, artist: $('artist').value, url: $('songurl').value.trim() }
  // The order of the home page and of the projects is changed by dragging, straight in the data.
  if (current) {
    const typed = { 'You give it': $('p-give').value, 'You get': $('p-get').value, 'My part': $('p-part').value, 'Built with': $('p-built').value }
    Object.assign(current, { name: $('p-name').value, question: $('p-question').value, what: $('p-what').value, started: $('p-started').value, kind: $('p-kind').value })
    // Lines keep the order they have on the project's page; a new one goes above "Built with".
    const rows = current.rows.map(([label, text]) => [label, label in typed ? typed[label] : text])
    for (const label of Object.keys(typed)) {
      if (rows.some(row => row[0] === label)) continue
      const last = rows.findIndex(row => row[0] === 'Built with')
      if (last < 0 || label === 'Built with') rows.push([label, typed[label]])
      else rows.splice(last, 0, [label, typed[label]])
    }
    current.rows = rows
    current.links = $('p-links').value.split('\\n').map(line => line.split('|').map(part => part.trim())).filter(parts => parts.length === 2)
    if (current.figure) Object.assign(current.figure, { alt: $('p-alt').value, caption: $('p-caption').value, bare: $('p-bare').checked })
  }
  return JSON.stringify({ site: data.site, projects: data.projects })
}
const touched = () => { $('save').disabled = collect() === saved }

// ---------- one block or one project in the panel ----------
function pick (key) {
  collect()
  current = null
  picked = key
  panel()
}
function edit (project) {
  collect()
  current = project
  picked = null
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
  panel()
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
  edit(project)
  touched()
  log('Fill in the form and add a screenshot. Its card shows up on the page once everything it needs is there. The page address will be /projects/' + slug + '/.')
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
    log('Screenshot added. Describe it in the two fields under it.')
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
    show(where)
    log('Logo replaced.')
  } catch (error) { log('Logo not replaced: ' + error.message) }
})

// ---------- the page on the stage ----------
// The real page, as built, in a frame. What can be edited or moved carries a
// mark from build.mjs: data-block (a part of the home page), data-project (a
// project's card, or its whole page) and data-row (a line on a project's page).
const WIDE = 1280 // narrower than this the stage is scaled down, so the page keeps its wide layout
function fit () {
  const box = $('stage-box')
  const scale = Math.min(1, box.clientWidth / WIDE)
  stage.style.width = box.clientWidth / scale + 'px'
  stage.style.height = box.clientHeight / scale + 'px'
  stage.style.transform = 'scale(' + scale + ')'
}
new ResizeObserver(fit).observe($('stage-box'))

// Shows a page. A new address each time, so the browser fetches the page again
// and the page takes it as arriving from itself: no entrance plays.
function show (path) {
  keep = path === where && stage.contentWindow ? stage.contentWindow.scrollY : 0
  where = path
  $('where').value = path
  stage.contentWindow.location.replace(path + '?m=' + Date.now())
}
$('where').addEventListener('change', () => { show($('where').value); panel() })
$('p-open').addEventListener('click', () => { if (current) { show('/projects/' + current.slug + '/'); panel() } })

const movable = '[data-row], li[data-project], [data-block]'
const stageStyle = [
  '.ask { display: none !important; }',
  'a { cursor: inherit !important; }',
  '[data-block], li[data-project], [data-row] { cursor: grab; }',
  '[data-block="hello"], article[data-project] :is(h1, .lede, figure, .links, .page-head .quiet) { cursor: pointer; }',
  '[data-block]:hover:not(:has(li[data-project]:hover)), li[data-project]:hover, [data-row]:hover, article[data-project] :is(h1, .lede, figure, .links, .page-head .quiet):hover { outline: 2px dashed color-mix(in oklab, var(--ink) 45%, transparent); outline-offset: 3px; }',
  '.m-on { outline: 3px solid var(--ink) !important; outline-offset: 3px; }',
  '.m-moving { opacity: 0.35; }',
  '.m-x.m-before { box-shadow: -0.45rem 0 0 var(--ink) !important; }',
  '.m-x.m-after { box-shadow: 0.45rem 0 0 var(--ink) !important; }',
  '.m-y.m-before { box-shadow: 0 -0.45rem 0 var(--ink) !important; }',
  '.m-y.m-after { box-shadow: 0 0.45rem 0 var(--ink) !important; }',
  '.m-into { outline: 4px solid var(--ink) !important; outline-offset: 3px; }',
].join('\\n')

let moving = null // what is being dragged: { kind, id, el }
let spot = null   // where it would land: { el, after, across } or { el, into }
const kindOf = el => el.dataset.row !== undefined ? 'row' : el.dataset.project !== undefined ? 'project' : 'block'
const under = event => event.target.nodeType === 1 ? event.target : event.target.parentElement
const clearSpot = () => { if (spot) spot.el.classList.remove('m-x', 'm-y', 'm-before', 'm-after', 'm-into'); spot = null }
// A list with one thing taken out and put back before or after another.
const placed = (list, item, beside, after) => { const rest = list.filter(each => each !== item); rest.splice(rest.indexOf(beside) + (after ? 1 : 0), 0, item); return rest }

// Where the dragged thing would land if let go here: beside a thing of its own
// kind (left or right of something narrow, above or below something wide), or,
// for a project, into a group.
function spotAt (event) {
  const from = under(event)
  if (!from) return null
  const page = stage.contentDocument
  const el = moving.kind === 'row' ? from.closest('[data-row]') : moving.kind === 'project' ? from.closest('li[data-project]') || from.closest('section[data-block]') : from.closest('[data-block]')
  if (!el || el === moving.el || el.dataset.block === 'hello') return null
  if (moving.kind === 'project' && el.dataset.block !== undefined) return groupOf(el.dataset.block) ? { el, into: true } : null
  const box = el.getBoundingClientRect()
  const across = moving.kind !== 'row' && box.width < page.documentElement.clientWidth * 0.7
  return { el, across, after: across ? event.clientX > box.left + box.width / 2 : event.clientY > box.top + box.height / 2 }
}

function dress () {
  const page = stage.contentDocument
  if (!page || !page.body) return
  page.head.append(Object.assign(page.createElement('style'), { textContent: stageStyle }))
  // Home sections can only be put in order on the home page, where their order is the page's.
  for (const el of page.querySelectorAll(movable)) el.draggable = kindOf(el) !== 'block' || (where === '/' && el.dataset.block !== 'hello')

  // A click picks what is under it. Nothing on the stage leads away from the page.
  page.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    const from = under(event)
    const el = from && from.closest('[data-row], [data-project], [data-block]')
    if (!el) return
    const card = from.closest('[data-project]')
    const project = card && data.projects.find(each => each.slug === card.dataset.project)
    if (!project) return pick(el.dataset.block)
    edit(project)
    const line = from.closest('[data-row]')
    const field = line ? { 'You give it': 'p-give', 'You get': 'p-get', 'My part': 'p-part', 'Built with': 'p-built' }[line.dataset.row]
      : from.closest('h1, h3') ? 'p-question' : from.closest('.lede b, .row b') ? 'p-name' : from.closest('.lede') ? 'p-what'
        : from.closest('figcaption') ? 'p-caption' : from.closest('figure') ? 'p-alt' : from.closest('.links') ? 'p-links' : from.closest('.page-head .quiet, .row span') ? 'p-started' : ''
    if (field) $(field).focus()
  }, true)

  page.addEventListener('dragstart', event => {
    const from = under(event)
    const el = from && from.closest(movable)
    if (!el || !el.draggable) return event.preventDefault()
    moving = { kind: kindOf(el), id: el.dataset.row || el.dataset.project || el.dataset.block, el }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', moving.id)
    event.dataTransfer.setDragImage(el, 24, 24)
    el.classList.add('m-moving')
  }, true)
  page.addEventListener('dragover', event => {
    if (!moving) return
    const next = spotAt(event)
    clearSpot()
    if (!next) return
    event.preventDefault()
    spot = next
    if (next.into) next.el.classList.add('m-into')
    else next.el.classList.add(next.across ? 'm-x' : 'm-y', next.after ? 'm-after' : 'm-before')
  })
  page.addEventListener('drop', event => {
    if (!moving || !spot) return
    event.preventDefault()
    const { kind, id } = moving
    const { el, after, into } = spot
    collect()
    if (kind === 'block') data.site.home = placed(data.site.home, id, el.dataset.block, after)
    if (kind === 'project') {
      const project = data.projects.find(each => each.slug === id)
      const beside = into ? null : data.projects.find(each => each.slug === el.dataset.project)
      project.group = into ? el.dataset.block : beside.group
      data.projects = into ? [...data.projects.filter(each => each !== project), project] : placed(data.projects, project, beside, after)
    }
    if (kind === 'row') {
      const project = data.projects.find(each => '/projects/' + each.slug + '/' === where)
      const row = label => project.rows.find(each => each[0] === label)
      project.rows = placed(project.rows, row(id), row(el.dataset.row), after)
    }
    save().catch(error => log('Not saved: ' + error.message))
  })
  page.addEventListener('dragend', () => {
    if (moving) moving.el.classList.remove('m-moving')
    moving = null
    clearSpot()
  })
  stage.contentWindow.scrollTo(0, keep)
  mark()
}
stage.addEventListener('load', dress)

// A tile's size is a change of layout, so it is saved and shown at once.
$('size').addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button || !TILES[picked]) return
  const sizes = { ...data.site.sizes }
  if (button.dataset.size) sizes[picked] = button.dataset.size
  else delete sizes[picked]
  data.site.sizes = sizes
  save().catch(error => log('Not saved: ' + error.message))
})

// ---------- save and publish ----------
// Saving writes content/site.json, builds the pages again and shows the page
// anew. The fields keep what is typed in them: only the data behind them is new.
async function save () {
  data = await post('/master/save', collect())
  for (const project of data.projects) built.add(project.slug)
  if (current) current = data.projects.find(project => project.slug === current.slug) || null
  saved = collect()
  touched()
  draw()
  show(where)
  log('Saved, and shown on the page. It is not live until you press Publish.')
}
document.addEventListener('input', touched)
// A field that was changed and left is saved, so the page shows it.
$('panel').addEventListener('change', event => { if (event.target.type !== 'file' && collect() !== saved) save().catch(error => log('Not saved yet: ' + error.message)) })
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
// /master#gainz opens with that project in the panel, on its own page.
const asked = data.projects.find(project => project.slug === location.hash.slice(1))
if (asked) { edit(asked); saved = collect(); stage.addEventListener('load', () => show('/projects/' + asked.slug + '/'), { once: true }) }
</script>
</html>
`

// ---------- the server ----------

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' }

const send = (res, status, type, data) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(data) }
const json = (res, status, data) => send(res, status, 'application/json', JSON.stringify(data))

// The site itself, so Preview shows the real pages: the pages come from
// .preview/ (drafts included), everything else straight from public/.
function sendFile (res, pathname) {
  let asked
  try { asked = decodeURIComponent(pathname) } catch { return send(res, 400, 'text/plain', 'Bad address') }
  for (const base of [previewDir, pub]) {
    let path = normalize(join(base, asked))
    if (path !== base && !path.startsWith(base + sep)) break
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
    if (existsSync(path)) return send(res, 200, types[extname(path)] || 'application/octet-stream', readFileSync(path))
  }
  send(res, 404, 'text/plain', 'Not found')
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
