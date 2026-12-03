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
const bar = $('.mast')
const pieces = $$('[data-in]').filter(piece => piece !== bar)
const onScreen = piece => piece.getBoundingClientRect().top < innerHeight * 0.96
const now = arrived ? [] : pieces.filter(onScreen)
const later = pieces.filter(piece => !onScreen(piece))
const land = { opacity: 1, y: 0, scale: 1, duration: 1.3, stagger: 0.07, clearProps: 'transform' }

gsap.set([...now, ...later], { opacity: 0, y: 40, scale: 0.975 })
if (!arrived) gsap.set(bar, { opacity: 0, y: -30 })
root.classList.add('ready') // from here on this file, not the stylesheet, decides what is seen

if (!arrived) gsap.to(bar, { opacity: 1, y: 0, duration: 1.2 })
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
//   1. I AM comes up, close together, above where the name will end
//   2. a copy of it slides down to the second line
//   3. WILL comes up in front of the copy, which closes up: WILLIAM. At the
//      same moment the first I travels left to stand over the W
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

  gsap.set(heading, { autoAlpha: 0 }) // unseen until the font is here and the letters can be measured
  heading.getBoundingClientRect() // lay it out now, so the font is asked for before the wait below
  document.fonts.ready.then(() => {
    const box = part => part.getBoundingClientRect()
    const scale = box(heading).width / heading.offsetWidth || 1 // the tile is still growing into place
    const gap = piece('hi-c', ' ')
    nameRow.append(gap)
    const space = box(gap).width
    gap.remove()

    // Where the top words stand at first: pulled together as an ordinary
    // phrase that ends where the top row ends. pull = how far that is from home.
    const pull = []
    let right = box(top.at(-1)).right
    for (let index = top.length - 1; index >= 0; index--) {
      const home = box(top[index])
      pull[index] = (right - home.width - home.left) / scale
      right -= home.width + space
    }
    // Each copied letter starts exactly on the letter it copies, one row up.
    const firsts = top.flatMap(word => [...word.children])
    const drop = (box(top[0]).top - box(copy[0]).top) / scale
    const from = copy.map((letter, index) => (box(firsts[index]).left - box(letter).left) / scale + pull[top.indexOf(firsts[index].parentNode)])

    gsap.set(top, { x: index => pull[index] })
    gsap.set(copy, { x: index => from[index], y: drop, autoAlpha: 0 })
    gsap.set(heading, { autoAlpha: 1 })
    gsap.timeline({ delay: 0.25 })
      .from(firsts, { yPercent: 110, duration: 1, stagger: 0.03 })
      .set(copy, { autoAlpha: 1 }, 0.9)
      .to(copy, { y: 0, duration: 0.9, ease: 'power3.inOut' }, 0.9)
      .to(copy, { x: 0, duration: 0.5, ease: 'power3.inOut' }, '>0.1')
      .from([...will, ...rest], { yPercent: 110, duration: 0.7, stagger: 0.03 }, '<')
      .to(top, { x: 0, duration: 0.7, ease: 'power3.inOut' }, '<') // a little quicker than the slide down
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

// ---------- The bar that opens into the menu ----------
const toggle = $('.mast-toggle')
const links = $$('.menu nav a')
const panes = $$('.menu .pane')
let open = false

// Each link has a picture; the one being pointed at (or focused) is shown.
function showPane (index) {
  panes.forEach((pane, i) => gsap.to(pane, { opacity: i === index ? 1 : 0, scale: i === index ? 1 : 1.05, duration: 0.7, overwrite: true }))
  links.forEach((link, i) => link.classList.toggle('on', i === index))
}

function setMenu (next) {
  if (next === open) return
  open = next
  toggle.setAttribute('aria-expanded', String(open))
  // Measure the bar as it is and as it will be, then grow or shrink between the two.
  const from = bar.getBoundingClientRect()
  gsap.killTweensOf(bar, 'width,height')
  gsap.set(bar, { clearProps: 'width,height' })
  bar.classList.toggle('open', open)
  const to = bar.getBoundingClientRect()
  bar.classList.add('open') // the menu stays drawn while the bar shrinks around it
  gsap.fromTo(bar, { width: from.width, height: from.height }, {
    width: to.width, height: to.height, duration: open ? 0.9 : 0.6, ease: 'expo.inOut',
    onComplete: () => { bar.classList.toggle('open', open); gsap.set(bar, { clearProps: 'width,height' }) },
  })
  if (open) {
    gsap.fromTo(links, { yPercent: 70, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.9, stagger: 0.07, delay: 0.3, overwrite: true })
    gsap.fromTo('.panes', { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, duration: 1, delay: 0.35, overwrite: true })
    showPane(Math.max(0, links.findIndex(link => link.hasAttribute('aria-current'))))
  } else {
    gsap.to([...links, '.panes'], { opacity: 0, duration: 0.25, overwrite: true })
  }
}

toggle.addEventListener('click', () => setMenu(!open))
links.forEach((link, index) => {
  link.addEventListener('pointerenter', () => showPane(index))
  link.addEventListener('focus', () => showPane(index))
})
addEventListener('keydown', event => {
  if (event.key === 'Escape' && open) { setMenu(false); toggle.focus() }
})
addEventListener('pointerdown', event => { if (open && !bar.contains(event.target)) setMenu(false) })
// Coming back with the Back button, the browser may show this page as it was left: close the menu.
addEventListener('pageshow', event => { if (event.persisted) setMenu(false) })

// The bar steps aside while someone reads: scrolling down past the top of the
// page lifts it away, and the first scroll up brings it back. An open menu stays.
lenis.on('scroll', ({ scroll, direction }) => {
  if (direction) bar.classList.toggle('away', direction > 0 && scroll > 160 && !open)
})

// The button leans toward the pointer while the pointer is over the bar.
const lean = { x: gsap.quickTo(toggle, 'x', { duration: 0.6, ease: 'power3' }), y: gsap.quickTo(toggle, 'y', { duration: 0.6, ease: 'power3' }) }
$('.mast-row').addEventListener('pointermove', event => {
  const box = toggle.getBoundingClientRect()
  lean.x((event.clientX - (box.left + box.width / 2)) * 0.12)
  lean.y((event.clientY - (box.top + box.height / 2)) * 0.25)
})
$('.mast-row').addEventListener('pointerleave', () => { lean.x(0); lean.y(0) })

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
