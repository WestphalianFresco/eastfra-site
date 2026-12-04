// Loaded in the <head>, so it runs before the first paint. Kept tiny on purpose.
const root = document.documentElement

// The stylesheet reads this class. With it, pieces marked data-in start unseen
// (site.js brings them in) and the bar becomes a button that opens the menu.
root.classList.add('js')

// Came here from another page of this site (not a first visit, not a reload):
// the entrance is the browser's cross-fade, so nothing starts unseen.
const activation = window.navigation && navigation.activation
if (activation && activation.from && activation.navigationType !== 'reload') root.classList.add('arrived')

// If site.js has not taken over by the time everything has loaded (a blocked or
// broken file), go back to the page as it is without scripts: all of it shown,
// the links in the bar.
addEventListener('load', () => { if (!root.classList.contains('ready')) root.classList.remove('js') })

// The question about being remembered: the banner on every page and the same
// two buttons on /privacy/. The answer stays in this browser, where blog.js
// reads it. With storage switched off nothing could be kept, so nothing is asked.
const said = () => { try { return localStorage.getItem('consent') } catch { return 'no' } }
function showChoice () {
  const answer = said()
  const ask = document.querySelector('.ask')
  if (ask) ask.hidden = Boolean(answer)
  for (const line of document.querySelectorAll('[data-choice]')) line.textContent = { yes: 'You accepted.', no: 'You declined.' }[answer] || 'You have not chosen yet.'
  for (const button of document.querySelectorAll('.terms [data-consent]')) button.setAttribute('aria-pressed', String(button.dataset.consent === answer))
}
addEventListener('DOMContentLoaded', () => {
  for (const button of document.querySelectorAll('[data-consent]')) {
    button.addEventListener('click', () => {
      const answer = button.dataset.consent
      try {
        localStorage.setItem('consent', answer)
        // A yes taken back: the site drops what it kept under this browser's id (src/blog.js).
        const id = localStorage.getItem('visitor')
        if (answer === 'no') localStorage.removeItem('name') // the commenter's name, kept only after a yes
        if (answer === 'no' && id) fetch('/api/forget', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ visitor: id }) }).catch(() => {})
      } catch { /* storage is off */ }
      showChoice()
    })
  }
  // "Cookie preferences" at the foot of the page brings the question back.
  for (const link of document.querySelectorAll('[data-ask]')) {
    link.addEventListener('click', event => {
      const ask = document.querySelector('.ask')
      if (!ask) return // no banner on this page: the link goes to /privacy/, which has the two buttons
      event.preventDefault()
      ask.hidden = false
      ask.querySelector('button').focus()
    })
  }
  showChoice()
})
// Back on a page the browser kept as it was: the answer may have been given since.
addEventListener('pageshow', event => { if (event.persisted) showChoice() })

// Going from one page of the site to another, the browser cross-fades the two
// (see @view-transition in styles.css). Here the title of the card that was
// clicked is tied to the headline of the page it opens, so one travels into the
// other, on the way there and on the way back.
const cardFor = address => [...document.querySelectorAll('.proj h3 a, a.title')].find(link => link.href === address)

// Two things on one page cannot both be the travelling title, so a page's own
// headline steps aside while one of its cards travels.
function travel (link) {
  const headline = document.querySelector('.page-head h1')
  if (headline) headline.style.viewTransitionName = 'none'
  link.style.viewTransitionName = 'title'
  return () => {
    link.style.viewTransitionName = ''
    if (headline) headline.style.viewTransitionName = ''
  }
}

// Leaving this page.
addEventListener('pageswap', event => {
  const link = event.viewTransition && event.activation && cardFor(event.activation.entry.url)
  if (link) travel(link)
})

// Arriving on this page.
addEventListener('pagereveal', event => {
  if (!event.viewTransition) return
  root.classList.add('arrived') // for browsers that cross-fade but could not answer the question above
  const from = window.navigation && navigation.activation && navigation.activation.from
  const link = from && cardFor(from.url)
  if (link) event.viewTransition.finished.finally(travel(link))
})
