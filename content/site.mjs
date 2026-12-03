// Everything the site says lives in content/site.json, and build.mjs turns it
// into pages. Change it in the master view (node write.mjs, then "Master") or
// by hand. Either way it is checked here before anything is built, so a slip
// stops with a sentence that says what is wrong.
//
// site       name and addresses; hello (the greeting); now (the words on the
//            "Currently working on" tile); listening (the typed piece on the
//            song tile: title, artist and an optional url, without which the
//            tile links to a YouTube Music search); home (the home page under
//            the greeting, top to bottom: the tiles 'github', 'listening',
//            'working' and 'blog', where tiles next to each other share a row,
//            and the project groups by their key); sizes (optional: how much
//            room a tile asks for, S, M or L, e.g. { "github": "L" }; a tile
//            without one keeps its own)
// groups     the project groups in order: [key, heading]
// projects   in the order they appear inside their group
//   kind     optional; replaces "Started" in the small line under the name
//   rows     [label, text]; the "Built with" row is a comma-separated list and
//            each item becomes a tag
//   figure   the screenshot on the project page: /img/<base>-<width>.webp for
//            every width listed
//   (the picture on a card is the logo at /logos/<slug>.svg: a silver outline,
//   made for the dark tile)
// smaller    short entries on the projects page without a page of their own
import { readFileSync } from 'node:fs'

export const siteFile = new URL('./site.json', import.meta.url)
export const TILES = ['github', 'listening', 'working', 'blog']
// The sizes a tile can be given: the columns it asks for of 12 on a wide
// screen and of 6 on a middle-sized one. Rows are still filled (pack, build.mjs).
export const SIZES = { S: { wide: 3, mid: 2 }, M: { wide: 4, mid: 3 }, L: { wide: 6, mid: 6 } }

// Returns the content if it is sound, and says what is wrong if it is not.
export function checkSite (data) {
  const fail = message => { throw new Error('Site content: ' + message) }
  const text = (value, what, max = 400) => (typeof value === 'string' && value.trim() && value.length <= max) || fail(what + ' is empty or too long')
  const web = (value, what) => (typeof value === 'string' && /^https?:\/\/\S+$/.test(value)) || fail(what + ' has to be a web address starting with http:// or https://')
  const whole = (value, what) => (Number.isInteger(value) && value > 0) || fail(what + ' has to be a whole number')
  const list = (value, what) => Array.isArray(value) || fail(what + ' is missing')

  const { site, groups, projects, smaller } = data || {}
  if (!site || typeof site !== 'object') fail('the "site" part is missing')
  for (const key of ['name', 'hello', 'now']) text(site[key], 'site.' + key)
  for (const key of ['url', 'github', 'linkedin']) web(site[key], 'site.' + key)
  if (!site.listening) fail('site.listening is missing')
  text(site.listening.title, 'the piece on the song tile')
  text(site.listening.artist, 'who the piece is by')
  if (site.listening.url) web(site.listening.url, "the piece's link")

  list(groups, 'groups')
  for (const group of groups) {
    if (!Array.isArray(group) || !/^[a-z0-9-]+$/.test(group[0] || '')) fail('a group needs a key in lower-case letters')
    text(group[1], 'the heading of group "' + group[0] + '"')
  }
  const groupKeys = groups.map(group => group[0])

  list(site.home, 'site.home')
  for (const key of site.home) if (!TILES.includes(key) && !groupKeys.includes(key)) fail('site.home lists "' + key + '", which is neither a tile nor a project group')
  if (new Set(site.home).size !== site.home.length) fail('site.home lists something twice')
  for (const [key, size] of Object.entries(site.sizes || {})) {
    if (!TILES.includes(key) || key === 'blog' || !SIZES[size]) fail('site.sizes gives "' + key + '" the size "' + size + '"; only the tiles github, listening and working take S, M or L')
  }

  list(projects, 'projects')
  const seen = new Set()
  for (const project of projects) {
    const name = '"' + (project.name || project.slug || 'a project') + '"'
    if (!/^[a-z0-9-]{1,60}$/.test(project.slug || '')) fail(name + ' needs an address name in lower-case letters, digits and hyphens')
    if (seen.has(project.slug)) fail('two projects share the address name "' + project.slug + '"')
    seen.add(project.slug)
    text(project.name, 'the name of ' + name)
    text(project.question, 'the question of ' + name)
    text(project.what, 'the one sentence on what ' + name + ' is')
    if (!groupKeys.includes(project.group)) fail(name + ' is in a group that does not exist')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(project.started || '')) fail(name + ' needs a start month')
    if (project.kind !== undefined) text(project.kind, 'the kind of ' + name, 60)
    list(project.rows, 'the rows of ' + name)
    for (const row of project.rows) {
      if (!Array.isArray(row)) fail('a row of ' + name + ' is broken')
      text(row[0], 'a row label of ' + name, 40)
      text(row[1], '"' + row[0] + '" of ' + name)
    }
    if (!project.rows.some(row => row[0] === 'Built with')) fail(name + ' needs a "Built with" line')
    list(project.links, 'the links of ' + name)
    for (const link of project.links) {
      if (!Array.isArray(link)) fail('a link of ' + name + ' is broken')
      text(link[0], 'a link label of ' + name, 60)
      web(link[1], 'the link "' + link[0] + '" of ' + name)
    }
    const figure = project.figure
    if (!figure || typeof figure !== 'object' || !figure.base) fail(name + ' needs a screenshot')
    if (!/^[a-z0-9-]{1,80}$/.test(figure.base || '')) fail('the screenshot of ' + name + ' has a broken file name')
    list(figure.widths, 'the screenshot sizes of ' + name)
    if (!figure.widths.length) fail(name + ' needs a screenshot')
    for (const width of [...figure.widths, figure.width, figure.height]) whole(width, 'a screenshot size of ' + name)
    text(figure.alt, 'the description of the screenshot of ' + name, 600)
    text(figure.caption, 'the caption of the screenshot of ' + name)
  }

  list(smaller, 'smaller')
  for (const item of smaller) {
    text(item.name, 'the name of a smaller thing')
    web(item.url, 'the link of "' + item.name + '"')
    text(item.text, 'the sentence about "' + item.name + '"')
  }
  return data
}

// Read fresh every time, so a build right after a save uses what was saved.
export const readSite = () => checkSite(JSON.parse(readFileSync(siteFile, 'utf8')))
