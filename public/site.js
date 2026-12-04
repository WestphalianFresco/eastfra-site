// Everything that moves. Loaded as a module at the end of <body>, after the
// four files in /vendor it uses: GSAP with ScrollTrigger and SplitText
// (animation), and Lenis (smooth scrolling). OGL (WebGL) is fetched further
// down, only on the home page, for the portrait. Motion plays for every visitor by choice: this
// file does not read the "reduce motion" setting.
const { gsap, ScrollTrigger, SplitText, Lenis } = window
const root = document.documentElement
const $ = (selector, scope = document) => scope.querySelector(selector)
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)]

if (!gsap || !ScrollTrigger || !SplitText || !Lenis) {
  // A library did not load: fall back to the page as it is without scripts.
  root.classList.remove('js')
  throw new Error('animation libraries missing')
}

gsap.registerPlugin(ScrollTrigger, SplitText)
gsap.config({ nullTargetWarn: false }) // some pages have nothing to bring in; that is not worth a warning
gsap.defaults({ ease: 'expo.out', duration: 1.1 })

// Came here from another page of the site: the browser's cross-fade was the
// entrance (first.js sets this), so what is already on screen stays put.
const arrived = root.classList.contains('arrived')
const started = performance.now()

// ---------- Smooth scrolling ----------
const lenis = new Lenis()
lenis.on('scroll', ScrollTrigger.update)
gsap.ticker.add(time => lenis.raf(time * 1000))
gsap.ticker.lagSmoothing(0)

// ---------- Entrances ----------
// Pieces marked data-in rise into place: the ones on screen right away, one
// after another, the rest when they are scrolled to.
const term = $('.term')
const pieces = $$('[data-in]')
const onScreen = piece => piece.getBoundingClientRect().top < innerHeight * 0.96
const now = arrived ? [] : pieces.filter(onScreen)
const later = pieces.filter(piece => !onScreen(piece))
const land = { opacity: 1, y: 0, scale: 1, duration: 1.3, stagger: 0.07, clearProps: 'transform' }

gsap.set([...now, ...later], { opacity: 0, y: 40, scale: 0.975 })
const typing = arrived ? null : typeLs() // hides what it will type before the stylesheet lets go of it
root.classList.add('ready') // from here on this file, not the stylesheet, decides what is seen

gsap.to(now, { ...land, delay: 0.1 })
ScrollTrigger.batch(later, { start: 'top bottom', once: true, onEnter: batch => gsap.to(batch, land) })

// Headlines come up letter by letter (wide capitals) or line by line (the
// italic ones) from behind their own baseline.
function riseText (target, pieces) {
  if (arrived && onScreen(target)) return
  SplitText.create(target, {
    type: pieces === 'chars' ? 'lines,words,chars' : 'lines', // words too, so a line never breaks inside one
    mask: 'lines',
    autoSplit: true, // splits again when the web font arrives or the line breaks change
    onSplit: split => gsap.from(split[pieces], {
      yPercent: 110, duration: 1.2, stagger: pieces === 'chars' ? 0.03 : 0.1, delay: onScreen(target) ? 0.25 : 0,
      scrollTrigger: { trigger: target, start: 'top 94%', once: true },
    }),
  })
}
$$('.page-head h1.caps, .name h2, .section h2').forEach(heading => riseText(heading, 'chars'))

// ---------- The greeting ----------
// "I am" is hiding inside "William": WILL + IAM. The greeting is set as a
// lockup that shows it, I over the W and AM over the AM (.hi in styles.css),
// and arrives in three beats:
//   1. IAM comes up, run together with no space, above where the name will end
//   2. a copy of it slides straight down to the second line
//   3. WILL comes up in front of the copy: WILLIAM. At the same moment the
//      first I travels left to stand over the W
//   4. room opens under the name for the sentence after it (.intro): the tile
//      keeps its size, so the lockup is pushed up, and the sentence rises in
//      line by line
// Any greeting whose first words, run together, sit inside its last word gets
// this. One without the wordplay gets the ordinary letter-by-letter entrance.
function greet (heading) {
  const said = heading.textContent.trim()
  const words = said.split(/\s+/)
  const name = words.pop()
  const key = words.join('').toLowerCase()
  const at = key ? name.toLowerCase().indexOf(key) : -1
  if (at < 0) return riseText(heading, 'chars')

  // The words go in as text nodes, never as HTML.
  const piece = (kind, ...inside) => { const part = document.createElement('span'); part.className = kind; part.append(...inside); return part }
  const letters = text => [...text].map(letter => piece('hi-c', letter))
  const top = words.map(word => piece('hi-word', ...letters(word)))
  const will = letters(name.slice(0, at))
  const copy = letters(name.slice(at, at + key.length))
  const rest = letters(name.slice(at + key.length))
  const nameRow = piece('hi-name', piece('hi-mask', ...will), ...copy)
  const lockup = piece('hi', piece('hi-top', ...top), nameRow, piece('hi-post', ...rest))
  lockup.setAttribute('aria-hidden', 'true') // the heading's label says it once, whole
  heading.setAttribute('aria-label', said)
  heading.replaceChildren(lockup)
  if (arrived) return

  const tile = heading.parentNode
  const intro = $('.intro', tile)
  gsap.set([heading, intro], { autoAlpha: 0 }) // unseen until the font is here and the letters can be measured
  heading.getBoundingClientRect() // lay it out now, so the font is asked for before the wait below
  document.fonts.ready.then(() => {
    const box = part => part.getBoundingClientRect()
    const scale = box(heading).width / heading.offsetWidth || 1 // the tile is still growing into place

    // Where the top words stand at first: run together with no space, right
    // above the letters they share with the name. pull = how far that is from home.
    const pull = []
    let right = box(top.at(-1)).right
    for (let index = top.length - 1; index >= 0; index--) {
      const home = box(top[index])
      pull[index] = (right - home.width - home.left) / scale
      right -= home.width
    }
    const firsts = top.flatMap(word => [...word.children])
    const drop = (box(top[0]).top - box(copy[0]).top) / scale // the copy starts exactly on the letters it copies, one row up

    gsap.set(top, { x: index => pull[index] })
    gsap.set(copy, { y: drop, autoAlpha: 0 })
    gsap.set(heading, { autoAlpha: 1 })
    const line = gsap.timeline({ delay: 0.25 })
      .from(firsts, { yPercent: 110, duration: 1, stagger: 0.03 })
      .set(copy, { autoAlpha: 1 }, 0.9)
      .to(copy, { y: 0, duration: 0.9, ease: 'power3.inOut' }, 0.9)
      .from([...will, ...rest], { yPercent: 110, duration: 0.7, stagger: 0.03 }, '>0.1')
      .to(top, { x: 0, duration: 0.7, ease: 'power3.inOut' }, '<') // a little quicker than the slide down
    if (!intro) return
    // The tile is held at its finished height, then the sentence folds shut, so
    // the lockup sits low until the sentence's room opens and pushes it up.
    gsap.set(tile, { minHeight: tile.offsetHeight })
    const gap = getComputedStyle(intro).marginTop
    const lines = SplitText.create(intro, { type: 'lines', mask: 'lines' })
    gsap.set(intro, { height: 0, marginTop: 0, overflow: 'clip', autoAlpha: 1 })
    line
      .to(intro, { height: 'auto', marginTop: gap, duration: 0.9, ease: 'power3.inOut' }, '>0.15')
      .from(lines.lines, { yPercent: 110, duration: 1, stagger: 0.08 }, '<0.35')
      .eventCallback('onComplete', () => { lines.revert(); gsap.set([tile, intro], { clearProps: 'all' }) })
  })
}
const hello = $('.hello h1')
if (hello) greet(hello)
$$('.page-head h1:not(.caps), .lost h1').forEach(heading => riseText(heading, 'lines'))

// The GitHub calendar fills in from the oldest week to the newest.
const calendar = $('.pulse .cal')
if (calendar && !(arrived && onScreen(calendar))) {
  gsap.from($$('i', calendar), {
    opacity: 0, duration: 0.5, ease: 'none', stagger: { amount: 0.9 }, delay: 0.4,
    scrollTrigger: { trigger: calendar, start: 'top 94%', once: true },
  })
}

// The footer engraving is printed once, left to right, when it is reached; after
// that it settles into place as the page comes to its end.
const plate = $('.plate')
if (plate) {
  gsap.fromTo(plate, { clipPath: 'inset(0% 100% 0% 0%)' }, {
    clipPath: 'inset(0% 0% 0% 0%)', duration: 2.4, ease: 'power3.inOut',
    scrollTrigger: { trigger: plate, start: 'top 82%', once: true },
  })
  gsap.fromTo(plate, { yPercent: 6 }, {
    yPercent: 0, ease: 'none',
    scrollTrigger: { trigger: '.foot', start: 'top bottom', end: 'bottom bottom', scrub: 0.6 },
  })
}

// ---------- Pointer ----------
// Dark tiles: a soft light sits under the pointer (the stylesheet draws it at --mx, --my).
for (const tile of $$('.tile.ink')) {
  tile.addEventListener('pointermove', event => {
    const box = tile.getBoundingClientRect()
    tile.style.setProperty('--mx', event.clientX - box.left + 'px')
    tile.style.setProperty('--my', event.clientY - box.top + 'px')
  })
}

// ---------- The terminal line ----------
// On a fresh visit the line types "ls", the five names come out, and then the
// caret blinks. Arriving from another page of the site it is simply there.
function typeLs () {
  const [cmdL, cmdS] = $$('.cmd i', term)
  const [toggleL, toggleS] = $$('.ls-toggle i', term)
  const chevron = $('.ls-toggle b', term)
  const names = $$('.ls a', term)
  gsap.set([cmdL, cmdS, toggleL, toggleS, chevron], { display: 'none' })
  gsap.set(names, { autoAlpha: 0 })
  return gsap.timeline({ delay: 0.15 })
    .set([cmdL, toggleL], { display: '' }, 0)
    .set([cmdS, toggleS, chevron], { display: '' }, 0.12)
    .to(names, { autoAlpha: 1, duration: 0.01, stagger: 0.06 }, 0.3)
}
const caret = $('.caret', term)
const blink = () => { gsap.set($$('.ls a', term), { clearProps: 'all' }); caret.classList.add('blink') }
if (typing) typing.eventCallback('onComplete', blink)
else blink()

// Phones: "ls ▾" opens the list of sections under the line.
const toggle = $('.ls-toggle', term)
function setList (open) {
  term.classList.toggle('open', open)
  toggle.setAttribute('aria-expanded', String(open))
}
toggle.addEventListener('click', () => setList(!term.classList.contains('open')))
addEventListener('pointerdown', event => { if (!term.contains(event.target)) setList(false) })

// The line steps aside while someone reads: scrolling down past the top of the
// page lifts it away, and the first scroll up brings it back. An open list stays.
lenis.on('scroll', ({ scroll, direction }) => {
  if (direction) term.classList.toggle('away', direction > 0 && scroll > 160 && !term.classList.contains('open'))
})

// ---------- The command palette ----------
// ⌘K (Ctrl K elsewhere), / or the button opens it. Typing filters the pages,
// projects and posts build.mjs listed in #ls-data; a few words run commands.
const palette = $('.palette')
const field = $('input', palette)
const hits = $('.hits', palette)
const out = $('.out', palette)
const keys = $('.keys', term)
const data = JSON.parse($('#ls-data').textContent)
if (!/Mac|iPhone|iPad/.test(navigator.platform)) keys.textContent = 'Ctrl K'
const go = href => { location.href = href }
const COMMANDS = {
  whoami: () => 'william\n\n' + data.intro,
  help: () => 'whoami     who I am\nls         what is here\nmail       write to me\ngithub     my code\nlinkedin   my profile\nplay       the song on repeat\nhelp       this list\n\nor type part of a page, a project or a post.',
  ls: () => 'blog/  projects/  hackathons/  now  music',
  'ls -a': () => '.  ..  .flag.txt  blog/  projects/  hackathons/  now  music', // the dotfile plain ls leaves out
  'ls -la': () => COMMANDS['ls -a'](),
  'ls -al': () => COMMANDS['ls -a'](),
  cat: () => 'cat: missing file operand',
  'cat flag.txt': () => 'cat: flag.txt: No such file or directory',
  'cat .flag.txt': () => atob('ZmxhZ3tkMHRmMWwzNV80cjNfbjB0X3MzY3IzdDV9'),
  mail: () => go(data.mail),
  github: () => go(data.github),
  linkedin: () => go(data.linkedin),
  play: () => go(data.song),
}
let shown = []
let active = 0

function openPalette () {
  setList(false)
  if (palette.open) return
  palette.showModal()
  field.value = ''
  list()
}
function list () {
  const typed = field.value.trim().toLowerCase()
  shown = data.entries.filter(entry => typed ? (entry.label + ' ' + (entry.words || '')).toLowerCase().includes(typed) : !entry.later)
  active = 0
  out.hidden = true
  hits.hidden = false
  draw()
}
function draw () {
  hits.replaceChildren(...shown.map((entry, index) => {
    const row = document.createElement('li')
    row.id = 'hit-' + index
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', String(index === active))
    row.append(document.createElement('span'), document.createElement('span'))
    row.firstChild.textContent = entry.label
    row.lastChild.textContent = entry.note
    row.addEventListener('pointermove', () => { if (active !== index) { active = index; draw() } })
    row.addEventListener('click', () => choose(entry))
    return row
  }))
  field.setAttribute('aria-activedescendant', shown.length ? 'hit-' + active : '')
  hits.children[active]?.scrollIntoView({ block: 'nearest' })
}
// A command's answer is printed under the line typed, as in a terminal. Text only.
function say (typed, text) {
  const echo = document.createElement('span')
  echo.className = 'echo'
  echo.textContent = '$ ' + typed + '\n'
  out.replaceChildren(echo, text)
  out.hidden = false
  hits.hidden = true
  field.value = ''
}
function choose (entry) {
  if (entry.href) return go(entry.href)
  const text = COMMANDS[entry.run]()
  if (typeof text === 'string') say(entry.run, text)
}
function enter () {
  const typed = field.value.trim().replace(/\s+/g, ' ')
  const key = typed.toLowerCase()
  if (Object.hasOwn(COMMANDS, key)) { const text = COMMANDS[key](); if (typeof text === 'string') say(typed, text); return } // own keys only, so "constructor" is not a command
  if (/^sudo\b/.test(key)) return say(typed, 'william is not in the sudoers file. This incident will be reported.')
  if (shown.length && out.hidden) return choose(shown[active])
  if (typed) say(typed, 'zsh: command not found: ' + typed.split(' ')[0])
}
field.addEventListener('input', list)
field.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!shown.length || !out.hidden) return
    active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length
    draw()
  }
  if (event.key === 'Enter') { event.preventDefault(); enter() }
})
palette.addEventListener('click', event => { if (!event.target.closest('.box')) palette.close() }) // a click on the dimmed page
keys.addEventListener('click', openPalette)
$('.run', term).addEventListener('click', openPalette)
addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); palette.open ? palette.close() : openPalette() }
  else if (event.key === '/' && !palette.open && !event.target.closest('input, textarea, select, [contenteditable]')) { event.preventDefault(); openPalette() }
  else if (event.key === 'Escape' && term.classList.contains('open')) { setList(false); toggle.focus() }
})
// Coming back with the Back button, the browser may show this page as it was left: close both.
addEventListener('pageshow', event => { if (event.persisted) { setList(false); if (palette.open) palette.close() } })

// ---------- What is playing ----------
// The tile arrives with the piece typed in content/site.mjs. If the Worker has a
// live answer (src/worker.js), that takes its place. The title comes from
// outside, so it goes in as text and never as HTML.
const tune = document.querySelector('.tune')
if (tune) {
  fetch('/listening.json').then(reply => reply.ok ? reply.json() : {}).then(song => {
    if (!song.title) return
    tune.querySelector('.label').textContent = song.playing ? 'Listening now' : 'Last played'
    const link = tune.querySelector('.piece a')
    link.textContent = song.title
    link.href = 'https://music.youtube.com/search?q=' + encodeURIComponent(song.title + ' ' + song.artist)
    tune.querySelector('.by').textContent = song.artist
    tune.classList.toggle('playing', song.playing)
    tune.querySelector('.disc img')?.remove() // that picture belongs to the typed piece; a live song gets the plain label
  }).catch(() => {}) // no answer: the typed piece stays
}

// ---------- WebGL: the living portrait ----------
const face = $('.face')
if (face) {
  import('/vendor/ogl-1.0.11.js').then(ogl => {
    // Where WebGL is missing or fails, the still picture stays.
    try { portrait(ogl, face) } catch (error) { console.warn('portrait stays still:', error.message) }
  }).catch(() => {})
}

// A CSS colour variable as three numbers from 0 to 1, for a shader.
function colour (name) {
  const hex = getComputedStyle(root).getPropertyValue(name).trim().slice(1)
  return [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
}

// Draw only while the canvas is on screen and the tab is in front.
function whileSeen (element, draw) {
  let seen = false
  new IntersectionObserver(entries => { seen = entries[0].isIntersecting }).observe(element)
  gsap.ticker.add(time => { if (seen && !document.hidden) draw(time) })
}

// The portrait: one point per dot of the still picture (the rows of digits in
// data-dots, 0 = no dot, 7 = the largest). The vertex shader moves every dot:
// it drifts (a slow wave), notices the pointer (dots nearby swell and step
// back), startles when tapped (a ring runs outward), and on a fresh visit
// flies in from a scattered cloud.
function portrait ({ Renderer, Program, Geometry, Mesh }, figure) {
  const still = $('img', figure)
  const rows = figure.dataset.dots.split(' ')
  const columns = rows[0].length
  const place = []; const size = []; const seed = []
  rows.forEach((row, r) => [...row].forEach((digit, c) => {
    if (digit === '0') return
    place.push((c + 0.5) / columns * 2 - 1, 1 - (r + 0.5) / rows.length * 2) // -1..1 across the picture, y up
    size.push(digit / 7)
    seed.push(Math.random(), Math.random(), Math.random())
  }))

  const canvas = document.createElement('canvas')
  const renderer = new Renderer({ canvas, alpha: true, premultipliedAlpha: true, dpr: Math.min(devicePixelRatio, 2) })
  const gl = renderer.gl
  const uniforms = {
    uTime: { value: 0 }, uIn: { value: 0 }, uHover: { value: 0 },
    uCentre: { value: [0, 0] }, uHalf: { value: [1, 1] }, uDot: { value: 8 },
    uPointer: { value: [0, 0] }, uTap: { value: [0, 0] }, uTapAt: { value: -100 },
    uColour: { value: colour('--paper') }, uHot: { value: colour('--mark') },
  }
  const program = new Program(gl, {
    uniforms, transparent: true, depthTest: false,
    vertex: /* glsl */ `
      attribute vec2 place;
      attribute float size;
      attribute vec3 seed;
      uniform float uTime, uIn, uHover, uDot, uTapAt;
      uniform vec2 uCentre, uHalf, uPointer, uTap;
      varying float vHeat;
      void main() {
        vec2 p = place;
        // drifts: a slow wave runs through the grid
        float wave = sin(p.y * 3.0 + p.x * 1.7 + uTime * 0.9) * 0.5 + 0.5;
        p += vec2(sin(uTime * 0.6 + p.y * 4.0), cos(uTime * 0.5 + p.x * 3.0)) * 0.006;
        // notices: dots near the pointer swell and step back from it
        vec2 away = p - uPointer;
        float near = smoothstep(0.45, 0.0, length(away)) * uHover;
        p += normalize(away + 0.0001) * near * 0.05;
        // bigger dots sit "closer", so they shift more as the pointer moves: a little depth
        p += uPointer * (size - 0.5) * 0.02 * uHover;
        // startles: a ring leaves the place that was tapped and dies out
        float since = uTime - uTapAt;
        vec2 out_ = p - uTap;
        float kick = exp(-pow((length(out_) - since * 1.7) * 6.0, 2.0)) * exp(-since * 1.6) * step(0.0, since);
        p += normalize(out_ + 0.0001) * kick * 0.14 + (seed.xy - 0.5) * kick * 0.1;
        // arrives: from a scattered cloud into its place, each dot at its own moment
        float t = clamp(uIn * 1.7 - seed.z * 0.7, 0.0, 1.0);
        t = 1.0 - pow(1.0 - t, 4.0);
        p = mix((seed.xy - 0.5) * 3.4, p, t);
        gl_Position = vec4(uCentre + p * uHalf, 0.0, 1.0);
        gl_PointSize = uDot * sqrt(size * (0.84 + wave * 0.16)) * (1.0 + near * 0.55 + kick * 1.2) * mix(0.25, 1.0, t);
        vHeat = max(near * 0.8, kick);
      }`,
    fragment: /* glsl */ `
      precision highp float;
      uniform vec3 uColour, uHot;
      varying float vHeat;
      void main() {
        float alpha = smoothstep(0.5, 0.4, length(gl_PointCoord - 0.5)); // a round dot with a soft edge
        gl_FragColor = vec4(mix(uColour, uHot, vHeat) * alpha, alpha);
      }`,
  })
  program.setBlendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const geometry = new Geometry(gl, {
    place: { size: 2, data: new Float32Array(place) },
    size: { size: 1, data: new Float32Array(size) },
    seed: { size: 3, data: new Float32Array(seed) },
  })
  const dots = new Mesh(gl, { mode: gl.POINTS, geometry, program })

  // The canvas covers the whole tile; the dots keep to where the still picture sits.
  function fit () {
    const width = figure.clientWidth; const height = figure.clientHeight
    renderer.setSize(width, height)
    uniforms.uCentre.value = [(still.offsetLeft + still.offsetWidth / 2) / width * 2 - 1, 1 - (still.offsetTop + still.offsetHeight / 2) / height * 2]
    uniforms.uHalf.value = [still.offsetWidth / width, still.offsetHeight / height]
    uniforms.uDot.value = still.offsetWidth / columns * renderer.dpr * 0.95
  }
  new ResizeObserver(fit).observe(figure)
  fit()

  const inPicture = event => {
    const box = still.getBoundingClientRect()
    return [(event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2]
  }
  figure.addEventListener('pointermove', event => {
    uniforms.uPointer.value = inPicture(event)
    gsap.to(uniforms.uHover, { value: 1, duration: 0.6, overwrite: true })
  })
  figure.addEventListener('pointerleave', () => gsap.to(uniforms.uHover, { value: 0, duration: 1.2, overwrite: true }))
  figure.addEventListener('pointerdown', event => {
    uniforms.uTap.value = inPicture(event)
    uniforms.uTapAt.value = uniforms.uTime.value
  })

  // Fly in only if the still picture has not been on screen long enough to be noticed.
  if (arrived || performance.now() - started > 700) uniforms.uIn.value = 1
  else gsap.to(uniforms.uIn, { value: 1, duration: 2.4, ease: 'power2.out', delay: 0.15 })

  figure.append(canvas)
  figure.classList.add('live')
  whileSeen(figure, time => { uniforms.uTime.value = time; renderer.render({ scene: dots }) })
}
