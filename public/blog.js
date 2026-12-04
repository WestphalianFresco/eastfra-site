// The part of the blog that talks to the server (src/blog.js): view counts,
// likes, comments, and the copy and share buttons. Loaded on the blog's pages
// only, and on its own: it needs none of the animation files. Everything that
// comes back from the server is put on the page as text, never as HTML.
const $ = (selector, scope = document) => scope.querySelector(selector)
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)]
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's')

async function send (path, data) {
  const reply = await fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const answer = await reply.json().catch(() => ({}))
  if (!reply.ok) throw new Error(answer.error || 'That did not work. Try again in a minute.')
  return answer
}

// Whether the visitor accepted being remembered (the banner; first.js keeps the
// answer). Read each time something is sent, so a yes counts from that moment.
const agreed = () => { try { return localStorage.getItem('consent') === 'yes' } catch { return false } }

// A made-up id kept in this browser, so a like can be taken back and counted
// once. It says nothing about who the visitor is. It is only made when it is
// needed (make): by a like, or once the visitor has accepted.
let id = ''
function visitor (make) {
  if (!id) {
    try { id = localStorage.getItem('visitor') || '' } catch { /* storage is off */ }
    if (!/^[0-9a-f-]{36}$/.test(id)) id = ''
  }
  if (!id && make) {
    id = crypto.randomUUID()
    try { localStorage.setItem('visitor', id) } catch { /* storage is off: a like lasts for this page only */ }
  }
  return id
}

// ---------- Lists of posts: views, likes and comments beside each ----------
const counted = $$('[data-count]')
if (counted.length) {
  fetch('/api/counts').then(reply => reply.ok ? reply.json() : {}).then(counts => {
    for (const place of counted) {
      const { views = 0, likes = 0, comments = 0 } = counts[place.dataset.count] || {}
      const parts = [views && plural(views, 'view'), likes && plural(likes, 'like'), comments && plural(comments, 'comment')].filter(Boolean)
      if (parts.length) place.textContent = ' · ' + parts.join(' · ')
    }
  }).catch(() => {}) // no answer: the list stays as it is
}

// ---------- Share ----------
const here = location.origin + location.pathname
for (const button of $$('[data-share]')) {
  if (button.dataset.share === 'copy' && navigator.clipboard) {
    button.hidden = false
    button.addEventListener('click', async () => {
      await navigator.clipboard.writeText(here).catch(() => {})
      button.textContent = 'Copied'
      setTimeout(() => { button.textContent = 'Copy link' }, 2000)
    })
  }
  // The phone's own share sheet, where there is one.
  if (button.dataset.share === 'sheet' && navigator.share) {
    button.hidden = false
    button.addEventListener('click', () => navigator.share({ title: document.title, url: here }).catch(() => {}))
  }
}

// ---------- One post: views, the like button, comments ----------
const talk = $('.talk')
if (talk) {
  const post = talk.dataset.post
  const like = $('.like')
  const list = $('.said', talk)
  const form = $('.say', talk)
  const status = $('[role=status]', form)
  const replying = $('[data-replying]', form)
  const shownAt = Date.now()
  let parent = null

  // A visit is counted once per browser tab, not on every reload.
  let fresh = true
  try {
    fresh = !sessionStorage.getItem('seen:' + post)
    sessionStorage.setItem('seen:' + post, '1')
  } catch { /* storage is off: every load counts, up to the server's limit */ }

  const piece = (tag, name, text) => {
    const made = document.createElement(tag)
    if (name) made.className = name
    if (text !== undefined) made.textContent = text
    return made
  }
  const day = at => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(at))

  function entry (comment, replies) {
    const item = piece('li')
    const who = piece('p', 'who')
    who.append(piece('b', '', comment.name))
    if (comment.mine) who.append(piece('span', 'badge', 'Author'))
    who.append(piece('time', 'quiet', day(comment.at)))
    item.append(who, piece('p', 'words', comment.body))
    if (!comment.parent) {
      const reply = piece('button', 'reply', 'Reply')
      reply.type = 'button'
      reply.addEventListener('click', () => replyTo(comment, item))
      item.append(reply)
      if (replies.length) {
        const under = piece('ol', 'replies')
        under.append(...replies.map(each => entry(each, [])))
        item.append(under)
      }
    }
    return item
  }

  function showComments (comments) {
    const top = comments.filter(comment => !comment.parent)
    list.replaceChildren(...top.map(comment => entry(comment, comments.filter(each => each.parent === comment.id))))
    $('[data-none]', talk).hidden = comments.length > 0
    $('h2', talk).textContent = comments.length ? plural(comments.length, 'comment') : 'Comments'
  }

  // The form moves under the comment being answered, and back when that is cancelled.
  function replyTo (comment, item) {
    parent = comment ? comment.id : null
    replying.hidden = !comment
    if (comment) {
      $('b', replying).textContent = comment.name
      item.append(form)
      form.elements.body.focus()
    } else talk.append(form)
  }
  $('[data-cancel]', form).addEventListener('click', () => replyTo(null))

  function showLike ({ likes, liked }) {
    like.hidden = false
    like.setAttribute('aria-pressed', String(liked))
    $('span', like).textContent = likes
  }
  like.addEventListener('click', async () => {
    like.disabled = true
    try { showLike(await send('like', { post, visitor: visitor(true) })) } catch { /* over the limit: the button stays as it was */ }
    like.disabled = false
  })

  try { form.elements.name.value = localStorage.getItem('name') || '' } catch { /* storage is off */ }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const button = $('[type=submit]', form)
    button.disabled = true
    status.textContent = 'Sending.'
    try {
      const fields = form.elements
      await send('comment', { post, parent, name: fields.name.value, email: fields.email.value, body: fields.body.value, topic: fields.topic.value, took: Date.now() - shownAt, visitor: visitor(agreed()), consent: agreed() })
      // The name is kept for next time only for a visitor who accepted (see /privacy/).
      if (agreed()) try { localStorage.setItem('name', fields.name.value) } catch { /* storage is off */ }
      fields.body.value = ''
      replyTo(null)
      status.textContent = 'Thank you. Your comment shows up here once it is approved.'
    } catch (error) { status.textContent = error.message }
    button.disabled = false
  })

  send('open', { post, visitor: visitor(agreed()), consent: agreed(), fresh }).then(state => {
    if (state.views) $('[data-views]').textContent = ' · ' + plural(state.views, 'view')
    showLike(state)
    showComments(state.comments)
    form.hidden = false
  }).catch(() => {
    // The server did not answer: say so where the comments would be, and keep the rest of the page.
    $('[data-none]', talk).textContent = 'Comments are not available right now.'
  })
}
