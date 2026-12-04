// Turns content/ into the pages in public/.   Run: node build.mjs
// Blog posts are written with the editor:      Run: node write.mjs
// No dependencies: pages are template strings, and every piece of text from
// content/site.json goes through esc() on its way into the HTML.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readSite, SIZES } from './content/site.mjs'

// What the site says (content/site.json). Read again at the start of every
// build, so the editor's next build shows what was just saved.
let { site, groups, projects, smaller } = readSite()

const root = dirname(fileURLToPath(import.meta.url))

const esc = text => String(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const dateFormat = options => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options })
const longDate = iso => dateFormat({ month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso + 'T00:00:00Z'))
const monthYear = ym => dateFormat({ month: 'long', year: 'numeric' }).format(new Date(ym + '-01T00:00:00Z'))

// A file's address with a fingerprint of its content, so a changed file is fetched again.
const fingerprint = content => createHash('sha256').update(content).digest('hex').slice(0, 8)
const stamped = file => '/' + file + '?v=' + fingerprint(readFileSync(join(root, 'public', file)))

// The address form of a title or a tag: lower case, digits and hyphens.
export const slugOf = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')

// A note is one file in content/notes/ named YYYY-MM-DD-some-slug.html. It
// opens with a comment holding "title:" and optional "summary:", "tags:" (a
// comma-separated list) and "edited:" (a YYYY-MM-DD date) lines; the rest of
// the file is the post's HTML and is used as written. Every post needs a
// screenshot: its first <img> is also the picture shown beside it in the
// lists. write.mjs is the editor for these files.
// ponytail: notes are HTML, not Markdown. Add a Markdown library here when
// writing posts by hand in HTML gets old.
export function readNotes (dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map(file => {
      const name = file.match(/^(\d{4}-\d{2}-\d{2})-([a-z0-9-]+)\.html$/)
      if (!name) return null
      const text = readFileSync(join(dir, file), 'utf8')
      const head = text.match(/^\s*<!--([\s\S]*?)-->/)
      const field = key => ((head ? head[1] : '').match(new RegExp('^\\s*' + key + ':\\s*(.+)$', 'm')) || [])[1]
      const title = field('title')
      if (!title) throw new Error(file + ' needs a "title:" line in its opening comment')
      const body = text.slice(head[0].length).trim()
      const image = (body.match(/<img[^>]*\ssrc="([^"]+)"/) || [])[1]
      if (!image) throw new Error(file + ' needs a screenshot: add at least one <img>')
      const edited = (field('edited') || '').trim()
      if (edited && !/^\d{4}-\d{2}-\d{2}$/.test(edited)) throw new Error(file + ': "edited:" must be a YYYY-MM-DD date')
      // A tag's page address is made from its letters, so it needs some (ponytail: English letters and digits only).
      const tags = [...new Set((field('tags') || '').split(',').map(tag => tag.trim()).filter(Boolean))]
      for (const tag of tags) if (!slugOf(tag)) throw new Error(file + ': the tag "' + tag + '" needs some English letters or digits')
      // About 220 words a minute, counted on the text without its tags.
      const minutes = Math.max(1, Math.round(body.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length / 220))
      return { file, date: name[1], slug: name[2], title: title.trim(), summary: (field('summary') || '').trim(), edited, tags, minutes, image, body }
    })
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date))
}

// ---------- GitHub activity ----------

// The public contribution calendar, read out of the page GitHub draws it on:
// one <td data-date data-level> per day (the level, 0 to 4, is the shade GitHub
// gives that day) and a <tool-tip> that says "9 contributions on ...".
// Returns [date, count, level] for every day, oldest first.
export function readCalendar (html) {
  const days = new Map()
  for (const [tag] of html.matchAll(/<td[^>]*data-date="\d{4}-\d{2}-\d{2}"[^>]*>/g)) {
    const read = name => (tag.match(new RegExp('\\s' + name + '="([^"]+)"')) || [])[1]
    days.set(read('id'), [read('data-date'), 0, Number(read('data-level')) || 0])
  }
  for (const [, id, text] of html.matchAll(/<tool-tip[^>]*\sfor="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) {
    if (days.has(id)) days.get(id)[1] = Number((text.match(/^\s*(\d+) contribution/) || [0, 0])[1])
  }
  // This page is someone else's text and ends up in ours, so a day is kept only
  // if it is a real date, a whole count and one of GitHub's five shades.
  const sound = ([date, count, level]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date + 'T00:00:00Z')) &&
    Number.isInteger(count) && count >= 0 && [0, 1, 2, 3, 4].includes(level)
  return [...days.values()].filter(sound).sort((a, b) => a[0].localeCompare(b[0]))
}

// Asks GitHub for the calendar and saves it in content/github.json. The build
// itself only reads that file, so it also works offline and inside the tests.
// ponytail: this reads GitHub's HTML, which can change shape without notice. If
// it does, the old numbers stay; move to the GraphQL API (needs a token) then.
async function refreshGithub (file) {
  try {
    const user = site.github.split('/').pop()
    const reply = await fetch('https://github.com/users/' + user + '/contributions', { signal: AbortSignal.timeout(15000) })
    if (!reply.ok) throw new Error('GitHub answered ' + reply.status)
    // GitHub's calendar runs on its own clock and can already show tomorrow as an empty day.
    const today = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, this computer's date
    const days = readCalendar(await reply.text()).filter(day => day[0] <= today)
    if (days.length < 360) throw new Error('only ' + days.length + ' days found in the calendar')
    writeFileSync(file, JSON.stringify({ days }) + '\n')
  } catch (error) {
    console.warn('GitHub activity not refreshed, keeping the saved numbers: ' + error.message)
  }
}

// The newest 16 weeks laid out the way GitHub draws them: a column per week with
// Sunday at the top, each day holding GitHub's own shade for it (null for a day
// GitHub has not listed), and a month's name over the first week that starts in
// it. The total counts those weeks only.
export function activity (days) {
  const all = []
  for (const [date, count, level] of days) {
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
    if (!all.length || weekday === 0) all.push({ starts: date, month: '', days: new Array(7).fill(null), count: 0 })
    all[all.length - 1].days[weekday] = level
    all[all.length - 1].count += count
  }
  const weeks = all.slice(-16) // about four months: squares big enough to read
  const monthOf = week => week.starts.slice(0, 7)
  const firsts = weeks.filter((week, index) => index === 0 || monthOf(week) !== monthOf(weeks[index - 1]))
  // A name needs about three weeks of room: a month cut short by the next name or by the edge goes without.
  firsts.forEach((week, index) => {
    const room = (firsts[index + 1] ? weeks.indexOf(firsts[index + 1]) : weeks.length) - weeks.indexOf(week)
    if (room >= 3) week.month = dateFormat({ month: 'short' }).format(new Date(week.starts + 'T00:00:00Z'))
  })
  return { weeks, total: weeks.reduce((sum, week) => sum + week.count, 0) }
}

// The calendar's HTML. It is one grid that the stylesheet fills column by
// column, eight cells to a column: first the weekday names, then for each week
// its month's name (or nothing) and its seven days.
function calendar (github) {
  const cells = ['', '', 'Mon', '', 'Wed', '', 'Fri', ''].map(name => '<span>' + name + '</span>')
  for (const week of github.weeks) {
    cells.push('<span>' + week.month + '</span>', ...week.days.map(level => level === null ? '<i></i>' : '<i class="l' + level + '"></i>'))
  }
  return `<div class="cal" role="img" aria-label="${github.total} contributions in the last 16 weeks, drawn as a calendar with one square per day">${cells.join('')}</div>`
}

// ---------- the portrait in dots ----------

// How much ink each character of the text portrait lays down, 0 to 1.
const density = { '@': 1, B: 0.9, Q: 0.9, 8: 0.88, N: 0.88, g: 0.82, Z: 0.7, S: 0.68, U: 0.66, h: 0.66, V: 0.62, F: 0.6, y: 0.6, C: 0.56, T: 0.5, j: 0.5, '}': 0.5, '{': 0.5, 7: 0.45, '=': 0.42, l: 0.4, '|': 0.4, '(': 0.38, '/': 0.35, '\\': 0.35, '!': 0.34, ';': 0.3, '"': 0.24, '^': 0.22, '-': 0.2, _: 0.2, "'": 0.14, '`': 0.1 }

// The text portrait (content/portrait-on-dark.svg: 49 rows of characters, each
// about twice as tall as wide) becomes a grid of square cells holding a dot size
// from 0 to 7. Returns the rows as strings of digits.
export function portraitDots (svg, columns = 60) {
  const cell = 9.6314 // width of one character in the drawing
  const grid = Array.from({ length: 49 }, () => new Array(91).fill(0))
  for (const [, x, y, text] of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>(.*?)<\/text>/g)) {
    const row = Math.round((Number(y) - 15) / 20); const first = Math.round(Number(x) / cell)
    const chars = text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    ;[...chars].forEach((char, index) => { if (grid[row] && first + index < 91) grid[row][first + index] = density[char] ?? 0.5 })
  }
  const rows = Math.round(columns * 980 / 876.5)
  const at = (r, c) => grid[Math.max(0, Math.min(48, r))][Math.max(0, Math.min(90, c))]
  const out = []
  for (let r = 0; r < rows; r++) {
    const fy = (r + 0.5) / rows * 49 - 0.5; const y0 = Math.floor(fy); const ty = fy - y0
    let line = ''
    for (let c = 0; c < columns; c++) {
      const fx = (c + 0.5) / columns * 91 - 0.5; const x0 = Math.floor(fx); const tx = fx - x0
      // Each cell is a blend of the four characters around it.
      const value = (at(y0, x0) * (1 - tx) + at(y0, x0 + 1) * tx) * (1 - ty) + (at(y0 + 1, x0) * (1 - tx) + at(y0 + 1, x0 + 1) * tx) * ty
      line += Math.round(value * 7)
    }
    out.push(line)
  }
  return out
}

// The same dots as a still picture: one path per dot size, each dot a zero-length
// line with round ends. Shown until (and unless) the live version in site.js starts.
function dotsSvg (rows, colour) {
  const pitch = 10; const bySize = {}
  rows.forEach((line, r) => [...line].forEach((digit, c) => {
    if (digit !== '0') (bySize[digit] ||= []).push('M' + (c * pitch + 5) + ' ' + (r * pitch + 5) + 'h0')
  }))
  const paths = Object.entries(bySize).map(([size, dots]) =>
    `<path stroke-width="${(pitch * 0.95 * Math.sqrt(size / 7)).toFixed(2)}" d="${dots.join('')}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rows[0].length * pitch} ${rows.length * pitch}" fill="none" stroke="${colour}" stroke-linecap="round">${paths}</svg>\n`
}

// ---------- pieces ----------

function image (figure, sizes, lazy = true) {
  const src = width => '/img/' + figure.base + '-' + width + '.webp'
  const largest = figure.widths[figure.widths.length - 1]
  return '<img src="' + src(largest) + '" srcset="' + figure.widths.map(w => src(w) + ' ' + w + 'w').join(', ') +
    '" sizes="' + sizes + '" width="' + figure.width + '" height="' + figure.height + '"' +
    (lazy ? ' loading="lazy" decoding="async"' : '') + ' alt="' + esc(figure.alt) + '">'
}

// How many of the 12 columns each project tile of a group takes. The first row
// shares its width with the group's name tile (3 columns).
export function spans (count) {
  if (count <= 0) return []
  const first = count === 1 ? [9] : count === 3 ? [3, 3, 3] : [5, 4]
  const out = [...first]
  for (let left = count - first.length; left > 0; left -= 3) out.push(...(left >= 3 ? [4, 4, 4] : left === 2 ? [6, 6] : [12]))
  return out
}

// One project tile. Its four parts (logo, question, name with date, tools) are
// direct children on purpose: the stylesheet lines each part up with the same
// part of the tiles beside it.
function card (project, span) {
  return `<li class="tile ink proj s${span}" data-project="${project.slug}" data-in>
  <div class="logo"><img src="/logos/${project.slug}.svg" width="512" height="512" alt="" loading="lazy" decoding="async"></div>
  <h3><a href="/projects/${project.slug}/">${esc(project.question)}</a></h3>
  <p class="row"><b>${esc(project.name)}</b><span>${meta(project)}</span></p>
  ${stack(project)}
</li>`
}

// The "Built with" row of a project as tags.
const stack = project => '<ul class="stack">' + project.rows.find(([label]) => label === 'Built with')[1]
  .split(', ').map(skill => '<li>' + esc(skill) + '</li>').join('') + '</ul>'

const meta = project => esc(project.kind ? project.kind + ', ' : 'Started ') + monthYear(project.started)

// One group: its name tile, then its projects.
function projectGroup ([key, label]) {
  const mine = projects.filter(project => project.group === key)
  const widths = spans(mine.length)
  return `<section class="bento group" data-block="${key}" aria-labelledby="${key}-heading">
  <div class="tile mark name s3" data-in><p class="quiet">${mine.length} ${mine.length === 1 ? 'project' : 'projects'}</p><h2 id="${key}-heading">${esc(label)}</h2></div>
  <ul class="cards">
${mine.map((project, index) => card(project, widths[index])).join('\n')}
  </ul>
</section>`
}

// Every group, for the projects page.
const projectGroups = () => groups.map(projectGroup).join('\n\n')

const dates = note => `<time datetime="${note.date}">${longDate(note.date)}</time>` +
  (note.edited ? `. Edited <time datetime="${note.edited}">${longDate(note.edited)}</time>` : '')

// A post's tags as links to each tag's own list. `current` is the tag whose page this is.
const tagLinks = (tags, current) => tags.length
  ? '<ul class="tags">' + tags.map(tag => `<li><a href="/notes/tags/${slugOf(tag)}/"${slugOf(tag) === current ? ' aria-current="page"' : ''}>${esc(tag)}</a></li>`).join('') + '</ul>'
  : ''

// Every tag in use with how many posts carry it, most used first. Two spellings
// with the same address ("Lean", "lean") are one tag, named as first written.
export function tagsOf (notes) {
  const all = new Map()
  for (const note of notes) {
    for (const tag of note.tags) {
      const slug = slugOf(tag)
      if (!all.has(slug)) all.set(slug, { slug, name: tag, notes: [] })
      all.get(slug).notes.push(note)
    }
  }
  return [...all.values()].sort((a, b) => b.notes.length - a.notes.length || a.name.localeCompare(b.name))
}

// The empty span is filled by blog.js with the post's views, likes and comments.
function noteList (notes, emptyText) {
  if (!notes.length) return '<p class="empty">' + esc(emptyText) + '</p>'
  return '<ul class="posts">\n' + notes.map(note =>
    `<li data-in><a class="shot" href="/notes/${note.slug}/" tabindex="-1" aria-hidden="true"><img src="${esc(note.image)}" alt="" loading="lazy" decoding="async"></a><div><a class="title" href="/notes/${note.slug}/">${esc(note.title)}</a>${note.summary ? '<p class="sum">' + esc(note.summary) + '</p>' : ''}<p class="quiet">${dates(note)}</p><p class="quiet">${note.minutes} min read<span data-count="${note.slug}"></span></p>${tagLinks(note.tags)}</div></li>`
  ).join('\n') + '\n</ul>'
}

// How wide each tile of a run is, in columns. Tiles are given by weight (how
// much room each would like). They fill rows in order, a new row starting when
// the next tile does not fit, and every row is stretched to the full width, so
// tiles can be put in any order and never leave a hole.
export function pack (weights, columns = 12) {
  const rows = [[]]
  const sum = row => row.reduce((total, weight) => total + weight, 0)
  for (const weight of weights.map(weight => Math.min(weight, columns))) {
    if (rows.at(-1).length && sum(rows.at(-1)) + weight > columns) rows.push([])
    rows.at(-1).push(weight)
  }
  return rows.flatMap(row => {
    const wide = row.map(weight => Math.round(weight * columns / sum(row)))
    if (wide.length) wide[wide.length - 1] += columns - sum(wide) // what rounding left over goes to the last tile
    return wide
  })
}

// One post tile on the home page. Like a project tile, its four parts (picture,
// title, what it is about, date) are direct children, so the stylesheet lines
// each part up with the same part of the tiles beside it. The summary line is
// there even when a post has none, to keep the four parts.
function postCard (note, span) {
  return `<li class="tile entry s${span}" data-in>
  <div class="shot"><img src="${esc(note.image)}" alt="" loading="lazy" decoding="async"></div>
  <h3><a href="/notes/${note.slug}/">${esc(note.title)}</a></h3>
  <p class="sum">${esc(note.summary)}</p>
  <p class="row"><time datetime="${note.date}">${longDate(note.date)}</time><span>${note.minutes} min read</span></p>
</li>`
}

// The home page's blog, built like a project group: its name tile, then the
// newest three posts.
function blogBlock (notes) {
  const shown = notes.slice(0, 3)
  const widths = spans(shown.length)
  return `<section class="bento group" data-block="blog" aria-labelledby="blog-heading">
  <div class="tile mark name s3" data-in><p class="quiet"><a href="/notes/">${notes.length} ${notes.length === 1 ? 'post' : 'posts'}</a></p><h2 id="blog-heading">Blog</h2></div>
  ${shown.length
    ? '<ul class="cards">\n' + shown.map((note, index) => postCard(note, widths[index])).join('\n') + '\n  </ul>'
    : '<p class="empty s9">Nothing posted yet.</p>'}
</section>`
}

// ---------- the page shell ----------

function layout ({ path, title, description, body, head = '', tail = '', ground, notes, github, files }) {
  // The terminal line. The prompt shows where this page is (/notes/ reads as
  // ~/blog, a hackathon project as ~/hackathons/...), and "> " marks its section.
  const groupOf = slug => (projects.find(project => project.slug === slug) || {}).group
  const parts = path.split('/').filter(Boolean)
  if (parts[0] === 'notes') parts[0] = 'blog'
  if (parts[0] === 'projects' && groupOf(parts[1]) === 'hackathon') parts[0] = 'hackathons'
  const count = group => projects.filter(project => project.group === group).length
  const sections = [
    ['blog/', '/notes/', notes.length + (notes.length === 1 ? ' post' : ' posts'), 'blog'],
    ['projects/', '/projects/#personal-heading', count('personal') + ' projects', 'projects'],
    ['hackathons/', '/projects/#hackathon-heading', count('hackathon') + ' builds', 'hackathons'],
    ['now', '/#doing-heading', 'working on'],
    ['music', '/#tune-heading', 'on repeat'],
  ]
  const ls = sections.map(([label, href, , key]) =>
    `<a href="${href}"${key && key === parts[0] ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ')
  const user = site.name.split(' ')[0].toLowerCase() + '@' + new URL(site.url).hostname.split('.')[0]
  // What the command palette can find and run (site.js reads it).
  const palette = {
    entries: [
      ...sections.map(([label, href, note]) => ({ label, href, note })),
      ...projects.map(project => project.group === 'hackathon'
        ? { label: 'hackathons/' + project.slug, note: 'hackathon', words: project.name, href: '/projects/' + project.slug + '/', later: true }
        : { label: 'projects/' + project.slug, note: 'project', words: project.name, href: '/projects/' + project.slug + '/', later: true }),
      ...notes.map(note => ({ label: 'blog/' + note.slug, note: 'post', words: note.title, href: '/notes/' + note.slug + '/', later: true })),
      ...['whoami', 'mail', 'github', 'linkedin', 'play', 'help'].map(run => ({ label: run, note: 'command', run })),
    ],
    intro: site.intro || '',
    mail: 'mailto:' + site.email,
    github: site.github,
    linkedin: site.linkedin,
    song: songLink(site.listening),
  }
  const canonical = path === '/404' ? '' : `<link rel="canonical" href="${site.url}${path}">\n`
  // The foot of every page: the whole site as lists of links, a column each.
  const map = [
    ['Site', [['Home', '/'], ['Projects', '/projects/'], ['Blog', '/notes/']]],
    ['Projects', projects.map(project => [project.name, '/projects/' + project.slug + '/'])],
    ['Blog topics', tagsOf(notes).map(tag => [tag.name, '/notes/tags/' + tag.slug + '/'])],
    ['Elsewhere', [['GitHub', site.github], ['LinkedIn', site.linkedin]]],
  ].filter(([, list]) => list.length).map(([heading, list]) => `<div>
          <h2>${heading}</h2>
          <ul>
            ${list.map(([label, href]) => `<li><a href="${esc(href)}">${esc(label)}</a></li>`).join('\n            ')}
          </ul>
        </div>`).join('\n        ')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}${canonical}${path === '/404' ? '<meta name="robots" content="noindex">\n' : ''}<meta name="theme-color" content="${ground}">
<link rel="preload" href="/fonts/archivo-expanded-black.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${files.styles}">
<script src="${files.first}"></script>
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:url" content="${site.url}${path === '/404' ? '/' : path}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:image" content="${site.url}/og-card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="William Fan, in wide dark blue capitals on rice white, beside a portrait drawn in dots.">
<meta name="twitter:card" content="summary_large_image">
${head}</head>
<body>
<a class="skip" href="#main">Skip to the content</a>

<header class="term">
  <div class="wrap term-row">
    <div class="ps1">
      <a class="prompt" href="/" aria-label="${esc(site.name)}, home"><span class="user">${esc(user)}</span><span class="dim">:</span><span class="path">${esc(['~', ...parts].join('/'))}</span><span class="dim">$</span></a>
      <span class="cmd" aria-hidden="true"><i>l</i><i>s</i></span>
      <button class="ls-toggle" type="button" aria-expanded="false" aria-controls="ls" aria-label="Sections"><span><i>l</i><i>s</i></span><b aria-hidden="true">▾</b></button>
      <span class="caret" aria-hidden="true"></span>
    </div>
    <nav class="ls" id="ls" aria-label="Primary">
      ${ls}
      <button class="run" type="button">search or run a command</button>
    </nav>
    <div class="end">
      <button class="keys" type="button" aria-haspopup="dialog" aria-label="Search the site and run commands">⌘K</button>
      <nav class="reach" aria-label="Elsewhere">
        <a href="${esc(site.linkedin)}" aria-label="LinkedIn" title="LinkedIn"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 10.5V17"/><path d="M8 7.4v.01"/><path d="M12 17v-6.5M12 13.6c0-1.8 1.2-3.1 2.6-3.1 1.5 0 2.4 1.1 2.4 2.9V17"/></svg></a>
        <a href="${esc(site.github)}" aria-label="GitHub" title="GitHub"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 19.6c-3 .9-3.4-1.5-5-1.9"/><path d="M14.8 21v-3.1c0-.9-.1-1.5-.6-2 2.6-.3 5.1-1.3 5.1-5.6 0-1.2-.4-2.2-1.1-3 .3-.9.3-2-.1-3.1 0 0-.9-.3-3 1.1a10.3 10.3 0 0 0-5.4 0C7.6 3.9 6.7 4.2 6.7 4.2c-.4 1.1-.4 2.2-.1 3.1-.7.8-1.1 1.8-1.1 3 0 4.3 2.5 5.3 5.1 5.6-.4.4-.6 1-.6 1.7V21"/></svg></a>
        <a href="mailto:${esc(site.email)}" aria-label="Email" title="${esc(site.email)}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m3.6 7.2 8.4 6 8.4-6"/></svg></a>
      </nav>
    </div>
  </div>
</header>

<main class="wrap" id="main">
${body}
</main>

<footer class="wrap">
  <div class="foot" data-in>
    <div class="foot-top">
      <a class="foot-name" href="/">${esc(site.name)}</a>
      <nav aria-label="Footer">
        ${map}
      </nav>
    </div>
    <img class="plate" src="/img/alpine-valley-1600.webp" srcset="/img/alpine-valley-1000.webp 1000w, /img/alpine-valley-1600.webp 1600w, /img/alpine-valley-2400.webp 2400w" sizes="(min-width: 84rem) 80rem, 96vw" width="2400" height="1677" loading="lazy" decoding="async" alt="An engraved alpine valley: a river between steep rocks, a walled town on a ridge, and travellers with pack mules on the road.">
    <div class="foot-end">
      <p class="credit">Engraving after Pieter Bruegel the Elder, Alpine Landscape with a Deep Valley, about 1555. The Metropolitan Museum of Art, public domain.</p>
      <p class="legal"><a href="/privacy/">Privacy</a><a href="/privacy/" data-ask>Cookie preferences</a></p>
    </div>
  </div>
</footer>

<aside class="ask" aria-label="Being remembered by this site" hidden>
  <p><b>May this site remember you?</b>If you accept, it keeps your city, your device and the posts you open and like, so I can see who is behind a comment. If you decline, none of that is kept. <a href="/privacy/">What this site keeps</a></p>
  <div class="choose"><button type="button" data-consent="no">Decline</button><button type="button" data-consent="yes">Accept</button></div>
</aside>

<dialog class="palette" aria-label="Search and commands">
  <div class="wrap"><div class="row12"><div class="box">
    <label class="q"><span aria-hidden="true">&gt;</span><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="a page, a project, a post, or help" role="combobox" aria-controls="hits" aria-expanded="true" aria-label="Search or command"></label>
    <ul class="hits" id="hits" role="listbox" aria-label="Matches" data-lenis-prevent></ul>
    <pre class="out" hidden></pre>
    <p class="hint">↑↓ move · ↵ open · esc close · help lists the commands</p>
  </div></div></div>
</dialog>
<!-- not everything shows up in a plain ls -->
<script type="application/json" id="ls-data">${JSON.stringify(palette).replace(/</g, '\\u003c')}</script>

<script src="/vendor/gsap-3.15.1.min.js" defer></script>
<script src="/vendor/ScrollTrigger-3.15.1.min.js" defer></script>
<script src="/vendor/SplitText-3.15.1.min.js" defer></script>
<script src="/vendor/lenis-1.3.30.min.js" defer></script>
<script src="${files.site}" type="module"></script>
${tail}</body>
</html>
`
}

// ---------- pages ----------

function homePage (notes, github, dots, files) {
  const person = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    mainEntity: { '@type': 'Person', name: site.name, url: site.url + '/', image: site.url + '/og-card.png', sameAs: [site.github, site.linkedin] },
  }
  return {
    path: '/',
    title: site.name,
    description: '', // none on the home page, by choice: link previews show the name and the card picture only
    // "<" is escaped so nothing in the data can close the script element early.
    head: '<script type="application/ld+json">\n' + JSON.stringify(person, null, 2).replace(/</g, '\\u003c') + '\n</script>\n',
    body: `<div class="bento">
  <div class="tile hello s8" data-block="hello" data-in>
    <h1>${esc(site.hello)}</h1>${site.intro ? `
    <p class="lede intro">${esc(site.intro)}</p>` : ''}
  </div>
  <figure class="tile ink face s4" data-in data-dots="${dots.join(' ')}" role="img" aria-label="Portrait of William Fan drawn in dots">
    <img src="${files.portrait}" width="${dots[0].length * 10}" height="${dots.length * 10}" alt="">
  </figure>
</div>

${homeSections(notes, github)}`,
  }
}

// Where the song tile leads: the piece's own link if one is typed in
// content/site.json, otherwise a YouTube Music search for it. site.js builds the
// same search address for a live song.
const songLink = song => song.url || 'https://music.youtube.com/search?q=' + encodeURIComponent(song.title + ' ' + song.artist)

// The record on the song tile wears the picture YouTube shows for the piece's
// video. The picture is fetched once per video and kept in public/img, so the
// page only ever loads pictures from this site (the CSP allows no others).
// A link that is not a YouTube video gives '' and the record keeps a plain label.
export const videoId = url => {
  try {
    const { hostname, pathname, searchParams } = new URL(url)
    const id = hostname === 'youtu.be'
      ? pathname.slice(1)
      : /(^|\.)youtube\.com$/.test(hostname) ? searchParams.get('v') || (pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/) || [])[1] : ''
    return /^[\w-]{11}$/.test(id || '') ? id : '' // the id goes into a file name, so nothing but its own 11 characters
  } catch { return '' }
}
const posterFile = id => join(root, 'public', 'img', 'tune-' + id + '.jpg')

// Saves the picture of the typed piece's video if it is not here yet. True when
// a new picture arrived (the pages then need building again to show it).
export async function refreshPoster () {
  const id = videoId(site.listening.url)
  if (!id || existsSync(posterFile(id))) return false
  try {
    const reply = await fetch('https://i.ytimg.com/vi/' + id + '/mqdefault.jpg', { signal: AbortSignal.timeout(15000) })
    if (!reply.ok || reply.headers.get('content-type') !== 'image/jpeg') throw new Error('YouTube answered ' + reply.status)
    writeFileSync(posterFile(id), Buffer.from(await reply.arrayBuffer()))
    return true
  } catch (error) {
    console.warn('No picture for the record, it keeps a plain label: ' + error.message)
    return false
  }
}
const poster = song => {
  const id = videoId(song.url)
  return id && existsSync(posterFile(id)) ? `<img src="/img/tune-${id}.jpg" width="320" height="180" alt="">` : ''
}

// The tiles that site.home can list, each with the room it would like on a
// wide screen and on a middle-sized one (see pack), and its HTML once its
// width is known.
const homeTiles = (notes, github) => ({
  github: {
    wide: 5,
    mid: 6,
    html: spans => `<section class="tile ink pulse ${spans}" data-block="github" aria-labelledby="github-heading" data-in>
  <div class="head"><h2 class="label" id="github-heading">GitHub activity</h2><p class="quiet"><a href="${site.github}">@${esc(site.github.split('/').pop())}</a></p></div>
  ${calendar(github)}
  <div class="head">
    <p class="quiet"><b>${github.total}</b> contributions in the last 16 weeks</p>
    <p class="legend quiet" aria-hidden="true">Less<i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i>More</p>
  </div>
</section>`,
  },
  listening: {
    wide: 3,
    mid: 2,
    html: spans => `<section class="tile mark tune ${spans}" data-block="listening" aria-labelledby="tune-heading" data-in>
  <h2 class="label" id="tune-heading">Music on repeat</h2>
  <div class="disc">${poster(site.listening)}</div>
  <div>
    <p class="piece"><a href="${esc(songLink(site.listening))}">${esc(site.listening.title)}</a></p>
    <p class="by">${esc(site.listening.artist)}</p>
  </div>
</section>`,
  },
  working: {
    wide: 4,
    mid: 4,
    html: spans => `<section class="tile doing ${spans}" data-block="working" aria-labelledby="doing-heading" data-in>
  <h2 class="label" id="doing-heading">Currently working on</h2>
  <p class="task">${esc(site.now)}</p>
</section>`,
  },
})

// The home page under the greeting, in the order site.home gives: tiles that
// follow one another share rows, and a project group is a block of its own.
function homeSections (notes, github) {
  const tiles = homeTiles(notes, github)
  const blocks = []
  let run = []
  const closeRun = () => {
    if (!run.length) return
    const wide = pack(run.map(tile => tile.wide))
    const mid = pack(run.map(tile => tile.mid), 6)
    blocks.push('<div class="bento">\n' + run.map((tile, index) => tile.html('s' + wide[index] + ' m' + mid[index])).join('\n') + '\n</div>')
    run = []
  }
  for (const key of site.home) {
    const group = groups.find(([name]) => name === key)
    // A tile given a size in site.sizes asks for that much room instead of its own.
    if (key === 'blog') { closeRun(); blocks.push(blogBlock(notes)) } else if (tiles[key]) run.push({ ...tiles[key], ...SIZES[(site.sizes || {})[key]] })
    else if (group) { closeRun(); blocks.push(projectGroup(group)) } else throw new Error('site.home lists "' + key + '", which is neither a tile nor a project group')
  }
  closeRun()
  return blocks.join('\n\n')
}

function projectsPage () {
  return {
    path: '/projects/',
    section: 'projects',
    title: 'Projects | William Fan',
    description: 'Personal projects and hackathon projects by William Fan.',
    body: `<header class="page-head">
  <h1 class="caps" data-in>Projects</h1>
</header>

${projectGroups()}

<section class="section" aria-labelledby="smaller-heading">
  <h2 id="smaller-heading" data-in>Smaller things</h2>
  <ul class="smaller">
${smaller.map(item => `    <li class="tile" data-in><a href="${item.url}">${esc(item.name)}</a><p>${esc(item.text)}</p></li>`).join('\n')}
  </ul>
</section>`,
  }
}

function projectPage (project, index) {
  const previous = projects[index - 1]
  const next = projects[index + 1]
  const rows = project.rows.map(([label, text]) =>
    `      <div data-row="${esc(label)}"><dt>${esc(label)}</dt><dd>${label === 'Built with' ? stack(project) : esc(text)}</dd></div>`).join('\n')
  const links = project.links.length
    ? '\n    <p class="links">' + project.links.map(([label, url]) => `<a href="${url}">${esc(label)}</a>`).join('') + '</p>'
    : ''
  return {
    path: '/projects/' + project.slug + '/',
    section: 'projects',
    title: project.name + ': ' + project.question + ' | William Fan',
    description: project.what,
    body: `<article data-project="${project.slug}">
  <header class="page-head">
    <p class="crumb" data-in><a href="/projects/">Projects</a></p>
    <h1 data-in>${esc(project.question)}</h1>
    <p class="lede" data-in><b>${esc(project.name)}.</b> ${esc(project.what)}</p>
    <p class="quiet" data-in>${meta(project)}</p>
  </header>
  <div class="body">
    <figure${project.figure.bare ? ' class="bare"' : ''} data-in>
      ${image(project.figure, '(min-width: 52rem) 42rem, 92vw', false)}
      <figcaption>${esc(project.figure.caption)}</figcaption>
    </figure>
    <div class="tile sheet" data-in>
    <dl>
${rows}
    </dl>${links}
    </div>
  </div>
</article>

<nav class="pager" aria-label="More projects" data-in>
  ${previous ? `<a rel="prev" href="/projects/${previous.slug}/"><span>Previous</span>${esc(previous.name)}</a>` : '<span></span>'}
  ${next ? `<a rel="next" href="/projects/${next.slug}/"><span>Next</span>${esc(next.name)}</a>` : '<span></span>'}
</nav>`,
  }
}

// The row of tags over a list of posts: "All", then every tag with its count.
const tagFilter = (notes, current) => {
  const tags = tagsOf(notes)
  if (!tags.length) return ''
  return `<ul class="tags filter" aria-label="Posts by tag" data-in><li><a href="/notes/"${current ? '' : ' aria-current="page"'}>All <span>${notes.length}</span></a></li>` +
    tags.map(tag => `<li><a href="/notes/tags/${tag.slug}/"${tag.slug === current ? ' aria-current="page"' : ''}>${esc(tag.name)} <span>${tag.notes.length}</span></a></li>`).join('') + '</ul>\n\n'
}

function notesPage (notes, files) {
  return {
    path: '/notes/',
    section: 'notes',
    title: 'Blog | William Fan',
    description: 'Blog posts by William Fan.',
    tail: blogScript(files),
    body: `<header class="page-head">
  <h1 class="caps" data-in>Blog</h1>
</header>

${tagFilter(notes)}${noteList(notes, 'Nothing posted yet.')}`,
  }
}

// One tag's posts. The address is /notes/tags/<the tag in address form>/.
function tagPage (tag, notes, files) {
  return {
    path: '/notes/tags/' + tag.slug + '/',
    section: 'notes',
    title: tag.name + ' | Blog | William Fan',
    description: 'Blog posts by William Fan tagged ' + tag.name + '.',
    tail: blogScript(files),
    body: `<header class="page-head">
  <p class="crumb" data-in><a href="/notes/">Blog</a></p>
  <h1 class="caps" data-in>${esc(tag.name)}</h1>
</header>

${tagFilter(notes, tag.slug)}${noteList(tag.notes, 'Nothing posted yet.')}`,
  }
}

// blog.js is the part of the blog that talks to the server: likes, views,
// comments, copy and share. Only the blog's pages load it.
const blogScript = files => `<script src="${files.blog}" type="module"></script>\n`

// Where each share link sends a post. Copy and the phone's own share sheet are
// buttons that blog.js brings to life; these three are plain links.
const shareLinks = (address, title) => [
  ['LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(address)],
  ['X', 'https://x.com/intent/post?text=' + encodeURIComponent(title) + '&url=' + encodeURIComponent(address)],
  ['Threads', 'https://www.threads.com/intent/post?text=' + encodeURIComponent(title) + '&url=' + encodeURIComponent(address)],
]

function notePage (note, index, notes, files) {
  const address = site.url + '/notes/' + note.slug + '/'
  const newer = notes[index - 1]
  const older = notes[index + 1]
  return {
    path: '/notes/' + note.slug + '/',
    section: 'notes',
    title: note.title + ' | William Fan',
    description: note.summary || note.title,
    head: '<link rel="preload" href="/fonts/newsreader.woff2" as="font" type="font/woff2" crossorigin>\n', // the text of a post is the one place Newsreader is used
    tail: blogScript(files),
    body: `<article class="note">
  <header class="page-head">
    <p class="crumb" data-in><a href="/notes/">Blog</a></p>
    <h1 data-in>${esc(note.title)}</h1>
    <p class="quiet" data-in>${dates(note)}</p>
    <p class="quiet" data-in>${note.minutes} min read<span data-views></span></p>${note.tags.length ? '\n    <div data-in>' + tagLinks(note.tags) + '</div>' : ''}
  </header>
  <div class="prose" data-in>
${note.body}
  </div>
  <div class="acts" data-in>
    <button class="like" type="button" aria-pressed="false" aria-label="Like this post" hidden><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 20.5 4.3 13a4.9 4.9 0 0 1 0-7 5 5 0 0 1 7 0l.7.7.7-.7a5 5 0 0 1 7 0 4.9 4.9 0 0 1 0 7Z"/></svg><span>0</span></button>
    <ul class="share" aria-label="Share this post">
      <li><button type="button" data-share="copy" hidden>Copy link</button></li>
      <li><button type="button" data-share="sheet" hidden>Share</button></li>
      ${shareLinks(address, note.title).map(([label, href]) => `<li><a href="${esc(href)}" target="_blank" rel="noopener">${label}</a></li>`).join('\n      ')}
    </ul>
  </div>
${newer || older
  ? `  <nav class="pager" aria-label="More posts" data-in>
    ${newer ? `<a rel="prev" href="/notes/${newer.slug}/"><span>Newer</span>${esc(newer.title)}</a>` : '<span></span>'}
    ${older ? `<a rel="next" href="/notes/${older.slug}/"><span>Older</span>${esc(older.title)}</a>` : '<span></span>'}
  </nav>
`
  : ''}<section class="talk" id="comments" aria-labelledby="talk-heading" data-post="${note.slug}">
  <h2 id="talk-heading">Comments</h2>
  <p class="quiet" data-none>No comments yet.</p>
  <ol class="said"></ol>
  <form class="say" hidden>
    <p class="quiet" data-replying hidden>Replying to <b></b>. <button type="button" data-cancel>Cancel</button></p>
    <label>Name<input name="name" maxlength="40" required autocomplete="name"></label>
    <label>Email (optional, never shown)<input name="email" type="email" maxlength="120" autocomplete="email"></label>
    <label class="trap" aria-hidden="true">Topic<input name="topic" tabindex="-1" autocomplete="off"></label>
    <label>Comment<textarea name="body" maxlength="2000" rows="4" required data-lenis-prevent></textarea></label>
    <div class="send"><button type="submit">Send</button><p class="quiet" role="status"></p></div>
    <p class="quiet">Comments are read by me first and show up here once approved. Plain text only. <a href="/privacy/">What is kept and for how long</a></p>
  </form>
  <noscript><p class="quiet">Comments, likes and view counts need JavaScript.</p></noscript>
</section>
</article>`,
  }
}

const notFoundPage = {
  path: '/404',
  title: 'Page not found | William Fan',
  description: 'Nothing lives at this address.',
  body: `<div class="lost">
  <h1 data-in>Where did that page go?</h1>
  <p data-in><a href="/">Go to the front page</a></p>
</div>`,
}

// What the site keeps about a visitor, in the order a visitor would ask. It has
// to stay true to src/blog.js, src/worker.js and public/blog.js: change it when
// they change, and move the date.
const mail = '<a href="mailto:privacy@eastfra.com">privacy@eastfra.com</a>'
const privacyPage = () => ({
  path: '/privacy/',
  title: 'What this site keeps | William Fan',
  description: 'What eastfra.com keeps about a visitor, why, for how long, and how to have it deleted.',
  body: `<header class="page-head">
  <h1 data-in>What this site keeps</h1>
</header>
<div class="terms" data-in>
  <p>This is my personal site. No company is behind it, there are no ads, and nothing about you is sold or shared. This page lists everything the site keeps about a visitor, why, and for how long. Questions and requests go to ${mail}.</p>
  <p class="quiet">Last updated December 3, 2026.</p>

  <h2>Your choice</h2>
  <p data-choice>You have not chosen yet.</p>
  <div class="choose"><button type="button" data-consent="no">Decline</button><button type="button" data-consent="yes">Accept</button></div>
  <p>You can change it here at any time. If you decline after accepting, what was kept about you is deleted at once.</p>

  <h2>If you accept</h2>
  <p>The site remembers your browser under a number, so I can see who is behind a comment and which posts they read. Only I can see what is kept under it:</p>
  <ul>
    <li>a random id, stored in your browser, that tells the site it is the same browser next time</li>
    <li>when you first came and when you last came</li>
    <li>your city, region and country, as Cloudflare works them out from your network address</li>
    <li>your browser and device, in words like Chrome on Mac</li>
    <li>which posts you opened, how often, and which you liked</li>
    <li>the comments you sent</li>
  </ul>
  <p>It is kept until you decline. If you open no post for 12 months, it is deleted on its own.</p>

  <h2>If you decline</h2>
  <p>None of that is kept. A comment you send is stored without a number, a place or a device, and your browser does not remember your name.</p>

  <h2>Kept either way</h2>
  <ul>
    <li>Your answer to the question, in your browser, until you clear the browser's storage.</li>
    <li>A note in the tab you read a post in, so a reload is not counted as a new view. It goes when the tab closes.</li>
    <li>How many times each post was opened, as a plain number.</li>
    <li>A like. Pressing the like button stores a random id in your browser and beside the post here, so the like counts once and you can take it back. It stays until you take the like back.</li>
    <li>A comment you send: the name and the text, and an email address if you typed one. Everyone can read a comment once I approve it. Nobody else sees the email, and I use it only to write back to you. The comment and the email stay until the comment is deleted. Your browser remembers the name for next time only if you accepted.</li>
    <li>A scrambled form of your network address, to limit how much one visitor can send. It is deleted after about a day. A comment keeps it only while it waits for approval, so the same comment is not stored twice.</li>
    <li>Requests for addresses that no page links to, the kind automated scanners try, with their network address, country, network and browser. That log is kept for 3 days.</li>
  </ul>

  <h2>Why</h2>
  <ul>
    <li>Remembering your browser: only because you said yes. Declining takes the yes back.</li>
    <li>Likes and comments: because you asked the site to keep them.</li>
    <li>The scrambled address and the scanner log: to keep spam and attacks off the site. Neither is used for anything else.</li>
  </ul>

  <h2>Where it goes</h2>
  <p>Cloudflare, a company in the United States, hosts this site and stores all of the above. Like any host, it sees each request your browser makes, with your network address. The requests that reach the site's script (views, likes, comments and the song on the front page) are logged for 3 days. What Cloudflare does on its side is in its <a href="https://www.cloudflare.com/privacypolicy/">privacy policy</a>. No other company's tracker or cookie runs here.</p>

  <h2>What you can ask</h2>
  <p>Write to ${mail} and within a month I will tell you what the site keeps about you, correct it, or delete it, a comment or a like included. Say which post and comment it is about, so I can find it. You can take back your yes at any time with Decline above. If you live in the EU or the UK, you can also complain to your data protection authority.</p>

  <h2>Children</h2>
  <p>This site is not meant for children under 13. If you are under 13, do not leave a comment or an email address. If you think a child has, write to me and I will delete it.</p>

  <h2>Changes</h2>
  <p>When what the site keeps changes, this page changes with it and the date at the top moves.</p>
</div>`,
})

// ---------- build ----------

// draftsDir is where unfinished posts wait (content/drafts/, kept out of git).
// Only the editor's preview passes it; the live site is always built without.
export function build ({ out = join(root, 'public'), notesDir = join(root, 'content', 'notes'), draftsDir } = {}) {
  ;({ site, groups, projects, smaller } = readSite())
  const notes = [...readNotes(notesDir), ...(draftsDir ? readNotes(draftsDir) : [])].sort((a, b) => b.date.localeCompare(a.date))
  const css = readFileSync(join(root, 'public', 'styles.css'), 'utf8')
  // The browser's toolbar colour follows the page's ground colour.
  const ground = css.match(/--paper:\s*(#[0-9a-f]{6})/i)[1]
  const github = activity(JSON.parse(readFileSync(join(root, 'content', 'github.json'), 'utf8')).days)
  const dots = portraitDots(readFileSync(join(root, 'content', 'portrait-on-dark.svg'), 'utf8'))

  const written = []
  const write = (file, text) => {
    mkdirSync(dirname(join(out, file)), { recursive: true })
    writeFileSync(join(out, file), text)
    written.push(file)
  }
  // The still portrait is drawn in the ground colour, for the dark tiles it sits on.
  const portrait = dotsSvg(dots, ground)
  write('portrait.svg', portrait)
  const files = { styles: stamped('styles.css'), first: stamped('first.js'), site: stamped('site.js'), blog: stamped('blog.js'), portrait: '/portrait.svg?v=' + fingerprint(portrait) }

  const pages = [
    homePage(notes, github, dots, files),
    projectsPage(),
    ...projects.map(projectPage),
    notesPage(notes, files),
    ...tagsOf(notes).map(tag => tagPage(tag, notes, files)),
    ...notes.map((note, index) => notePage(note, index, notes, files)),
    privacyPage(),
    notFoundPage,
  ]
  for (const page of pages) {
    write(page.path === '/404' ? '404.html' : page.path.slice(1) + 'index.html', layout({ ...page, ground, notes, github, files }))
  }
  const urls = pages.filter(page => page.path !== '/404').map(page => '  <url><loc>' + site.url + page.path + '</loc></url>')
  write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n')
  return written
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await refreshGithub(join(root, 'content', 'github.json'))
  await refreshPoster()
  const written = build()
  console.log('built ' + written.length + ' files: ' + written.join(', '))
}
