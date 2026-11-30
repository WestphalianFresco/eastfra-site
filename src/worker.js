// Runs in front of the static files. Its only job is to give the site one
// address: anything on http:// or www. is sent to https://eastfra.com.
// ponytail: every request passes through here, so the free plan's 100,000
// requests a day is the ceiling. If traffic gets near that, turn on
// "Always Use HTTPS" in the Cloudflare dashboard and drop run_worker_first.
const HOST = 'eastfra.com'

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    const ours = url.hostname === HOST || url.hostname === 'www.' + HOST
    if (ours && (url.protocol !== 'https:' || url.hostname !== HOST)) {
      return Response.redirect('https://' + HOST + url.pathname + url.search, 301)
    }
    return env.ASSETS.fetch(request)
  },
}
