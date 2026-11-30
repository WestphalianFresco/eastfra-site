// Turns content/ into the pages in public/.   Run: node build.mjs
// No dependencies: pages are template strings, and every piece of text from
// content/site.mjs goes through esc() on its way into the HTML.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { site, intro, now, projects, smaller } from './content/site.mjs'

const root = dirname(fileURLToPath(import.meta.url))

const esc = text => String(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const dateFormat = options => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options })
const longDate = iso => dateFormat({ month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso + 'T00:00:00Z'))
const monthYear = ym => dateFormat({ month: 'long', year: 'numeric' }).format(new Date(ym + '-01T00:00:00Z'))

// A note is one file in content/notes/ named YYYY-MM-DD-some-slug.html. It
// opens with a comment holding "title:" and "summary:" lines; the rest of the
// file is the post's HTML and is used as written.
// ponytail: notes are HTML, not Markdown. Add a Markdown library here when
// writing posts by hand in HTML gets old.
function readNotes (dir) {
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
      return { date: name[1], slug: name[2], title: title.trim(), summary: (field('summary') || '').trim(), body: text.slice(head[0].length).trim() }
    })
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date))
}

// ---------- pieces ----------

function image (figure, sizes, lazy = true) {
  const src = width => '/img/' + figure.base + '-' + width + '.webp'
  const largest = figure.widths[figure.widths.length - 1]
  return '<img src="' + src(largest) + '" srcset="' + figure.widths.map(w => src(w) + ' ' + w + 'w').join(', ') +
    '" sizes="' + sizes + '" width="' + figure.width + '" height="' + figure.height + '"' +
    (lazy ? ' loading="lazy" decoding="async"' : '') + ' alt="' + esc(figure.alt) + '">'
}

function card (project, heading) {
  const href = '/projects/' + project.slug + '/'
  const frame = 'shot fit-' + project.figure.fit + (project.figure.dark ? ' on-dark' : '')
  return `<li class="card">
  <a class="${frame}" href="${href}" tabindex="-1" aria-hidden="true">${image({ ...project.figure, alt: '' }, '(min-width: 52rem) 34rem, 92vw')}</a>
  <${heading}><a href="${href}">${esc(project.question)}</a></${heading}>
  <p class="what"><b>${esc(project.name)}.</b> ${esc(project.what)}</p>
  <p class="meta">${esc(project.kind)}, started ${monthYear(project.started)}</p>
</li>`
}

function noteList (notes, emptyText) {
  if (!notes.length) return '<p class="empty">' + esc(emptyText) + '</p>'
  return '<ul class="entries">\n' + notes.map(note =>
    `<li><time datetime="${note.date}">${longDate(note.date)}</time><div><a href="/notes/${note.slug}/">${esc(note.title)}</a>${note.summary ? '<p>' + esc(note.summary) + '</p>' : ''}</div></li>`
  ).join('\n') + '\n</ul>'
}

// ---------- the page shell ----------

function layout ({ path, title, description, section, body, head = '', styles }) {
  const nav = [['Projects', '/projects/', 'projects'], ['Notes', '/notes/', 'notes']]
    .map(([label, href, key]) => `<a href="${href}"${section === key ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ')
  const canonical = path === '/404' ? '' : `<link rel="canonical" href="${site.url}${path}">\n`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical}${path === '/404' ? '<meta name="robots" content="noindex">\n' : ''}<meta name="theme-color" content="#12354e">
<link rel="preload" href="/fonts/sofia-sans-extra-condensed.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/sofia-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css?v=${styles}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:url" content="${site.url}${path === '/404' ? '/' : path}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${site.url}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="What does William Fan build? Set in yellow-green condensed lettering on dark blue, beside an orange portrait drawn in text characters.">
<meta name="twitter:card" content="summary_large_image">
${head}</head>
<body>
<a class="skip" href="#main">Skip to the content</a>

<header class="wrap">
  <div class="mast">
    <a href="/">${esc(site.name)}</a>
    <nav aria-label="Primary">
      ${nav}
      <a href="${site.github}">GitHub</a>
      <a href="${site.linkedin}">LinkedIn</a>
    </nav>
  </div>
</header>

<main class="wrap" id="main">
${body}
</main>

<footer class="wrap">
  <div class="foot">
    <p><a href="/">${esc(site.name)}</a></p>
    <p class="colophon">Set in Sofia Sans. Colours from Sanzo Wada's Dictionary of Color Combinations, no. 141. Served from Cloudflare Workers.</p>
  </div>
</footer>

</body>
</html>
`
}

// ---------- pages ----------

function homePage (notes, portrait) {
  const featured = projects.filter(project => project.featured)
  const person = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    mainEntity: {
      '@type': 'Person',
      name: site.name,
      url: site.url + '/',
      image: site.url + '/og.png',
      description: 'Information science and math student who builds AI agents, LLM tooling and small forecasting studies.',
      knowsAbout: ['Software engineering', 'AI agents', 'LLM tooling', 'Machine learning', 'Cybersecurity'],
      sameAs: [site.github, site.linkedin],
    },
  }
  return {
    path: '/',
    title: 'William Fan: software that answers one question at a time',
    description: 'William Fan builds small tools that each answer one question and say how far to trust the answer: a construction cost estimator, a token speedometer, a survey agent, a whale migration game and forecasting studies.',
    // "<" is escaped so nothing in the data can close the script element early.
    head: '<script type="application/ld+json">\n' + JSON.stringify(person, null, 2).replace(/</g, '\\u003c') + '\n</script>\n',
    body: `<section class="intro">
  <div>
    <h1>${esc(intro.hello)}</h1>
    <p class="lede">${esc(intro.lede)}</p>
    <p class="bio">${esc(intro.bio)}</p>
  </div>
  <figure class="portrait" role="img" aria-label="Portrait of William Fan drawn in text characters">
${portrait}  </figure>
</section>

<div class="strip">
  <section aria-labelledby="now-heading">
    <h2 id="now-heading">Now</h2>
    <p>${esc(now.text)}</p>
    <p class="stamp">Updated <time datetime="${now.updated}">${longDate(now.updated)}</time></p>
  </section>
  <section aria-labelledby="notes-heading">
    <h2 id="notes-heading">Notes</h2>
    ${noteList(notes.slice(0, 3), 'Nothing posted yet. Notes on what I build, and what I learn building it, will go here.')}
    ${notes.length > 3 ? '<p class="more"><a href="/notes/">All ' + notes.length + ' notes</a></p>' : ''}
  </section>
</div>

<section class="section" aria-labelledby="projects-heading">
  <div class="section-head">
    <h2 id="projects-heading">Projects</h2>
    <a href="/projects/">All ${projects.length} projects</a>
  </div>
  <ul class="cards">
${featured.map(project => card(project, 'h3')).join('\n')}
  </ul>
</section>`,
  }
}

function projectsPage () {
  return {
    path: '/projects/',
    section: 'projects',
    title: 'Projects | William Fan',
    description: 'Every project by William Fan, each introduced by the question it answers.',
    body: `<header class="page-head">
  <h1>Projects</h1>
  <p class="lede">Each one answers a single question. Open one to see what it takes in, what it gives back, and the catch.</p>
</header>

<ul class="cards">
${projects.map(project => card(project, 'h2')).join('\n')}
</ul>

<section class="section" aria-labelledby="smaller-heading">
  <h2 id="smaller-heading">Smaller things</h2>
  <ul class="smaller">
${smaller.map(item => `    <li><a href="${item.url}">${esc(item.name)}</a><p>${esc(item.text)}</p></li>`).join('\n')}
  </ul>
</section>`,
  }
}

function projectPage (project, index) {
  const previous = projects[index - 1]
  const next = projects[index + 1]
  const rows = project.rows.map(([label, text]) =>
    `      <div${label === 'The catch' ? ' class="catch"' : ''}><dt>${esc(label)}</dt><dd>${esc(text)}</dd></div>`).join('\n')
  const links = project.links.length
    ? '\n    <p class="links">' + project.links.map(([label, url]) => `<a href="${url}">${esc(label)}</a>`).join('') + '</p>'
    : ''
  return {
    path: '/projects/' + project.slug + '/',
    section: 'projects',
    title: project.name + ': ' + project.question + ' | William Fan',
    description: project.what,
    body: `<article>
  <header class="page-head">
    <p class="crumb"><a href="/projects/">Projects</a></p>
    <h1>${esc(project.question)}</h1>
    <p class="lede"><b>${esc(project.name)}.</b> ${esc(project.what)}</p>
    <p class="meta">${esc(project.kind)}, started ${monthYear(project.started)}</p>
  </header>
  <div class="body">
    <figure${project.figure.bare ? ' class="bare"' : ''}>
      ${image(project.figure, '(min-width: 52rem) 42rem, 92vw', false)}
      <figcaption>${esc(project.figure.caption)}</figcaption>
    </figure>
    <div class="sheet">
    <dl>
${rows}
    </dl>${links}
    </div>
  </div>
</article>

<nav class="pager" aria-label="More projects">
  ${previous ? `<a rel="prev" href="/projects/${previous.slug}/"><span>Previous</span>${esc(previous.name)}</a>` : '<span></span>'}
  ${next ? `<a rel="next" href="/projects/${next.slug}/"><span>Next</span>${esc(next.name)}</a>` : '<span></span>'}
</nav>`,
  }
}

function notesPage (notes) {
  return {
    path: '/notes/',
    section: 'notes',
    title: 'Notes | William Fan',
    description: 'Notes by William Fan on what he builds and what he learns building it.',
    body: `<header class="page-head">
  <h1>Notes</h1>
</header>

${noteList(notes, 'Nothing posted yet. Notes on what I build, and what I learn building it, will go here.')}`,
  }
}

function notePage (note) {
  return {
    path: '/notes/' + note.slug + '/',
    section: 'notes',
    title: note.title + ' | William Fan',
    description: note.summary || note.title,
    body: `<article class="note">
  <header class="page-head">
    <p class="crumb"><a href="/notes/">Notes</a></p>
    <h1>${esc(note.title)}</h1>
    <p class="meta"><time datetime="${note.date}">${longDate(note.date)}</time></p>
  </header>
  <div class="prose">
${note.body}
  </div>
</article>`,
  }
}

const notFoundPage = {
  path: '/404',
  title: 'Page not found | William Fan',
  description: 'Nothing lives at this address.',
  body: `<div class="lost">
  <h1>Where did that page go?</h1>
  <p>Nothing lives at this address. Everything on the site starts from the front page.</p>
  <p><a href="/">Go to the front page</a></p>
</div>`,
}

// ---------- build ----------

export function build ({ out = join(root, 'public'), notesDir = join(root, 'content', 'notes') } = {}) {
  const notes = readNotes(notesDir)
  const portrait = readFileSync(join(root, 'content', site.darkGround ? 'portrait-on-dark.svg' : 'portrait-on-light.svg'), 'utf8')
  // The stylesheet is cached for a year, so its address carries a fingerprint of its content.
  const styles = createHash('sha256').update(readFileSync(join(root, 'public', 'styles.css'))).digest('hex').slice(0, 8)

  const pages = [
    homePage(notes, portrait),
    projectsPage(),
    ...projects.map(projectPage),
    notesPage(notes),
    ...notes.map(notePage),
    notFoundPage,
  ]
  const written = []
  const write = (file, text) => {
    mkdirSync(dirname(join(out, file)), { recursive: true })
    writeFileSync(join(out, file), text)
    written.push(file)
  }
  for (const page of pages) {
    write(page.path === '/404' ? '404.html' : page.path.slice(1) + 'index.html', layout({ ...page, styles }))
  }
  const urls = pages.filter(page => page.path !== '/404').map(page => '  <url><loc>' + site.url + page.path + '</loc></url>')
  write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n')
  return written
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const written = build()
  console.log('built ' + written.length + ' files: ' + written.join(', '))
}
