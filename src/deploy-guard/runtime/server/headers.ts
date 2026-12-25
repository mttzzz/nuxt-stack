import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'
import { getRequestHeader, getRequestURL, useRuntimeConfig } from 'nuxt/server'

/* Headers of every response: the build that produced it, and `Cache-Control` if it has none of its own.

   `Cache-Control` is not set through `routeRules`: Nitro 3 applies them AFTER the endpoint, and a rule for `/api/**` would overwrite the
   endpoint's own header (files, metrics). The project's rules and endpoints take precedence; the exception is browser navigation. */
export default definePlugin((nitroApp) => {
  const { app, deployGuard } = useRuntimeConfig()

  nitroApp.hooks.hook('request', (event) => {
    /* Through `event.res`, not the finished response: this way h3 rebuilds the endpoint's `Response`, and the headers that are immutable on
       `Response.redirect()` and `fetch()` can be added to below. */
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed as cut-down `HTTPEvent`, an `H3Event` arrives */
    const { res } = event as H3Event
    res.headers.set('x-app-build-id', app.buildId)
    res.errHeaders.set('x-app-build-id', app.buildId)
  })

  nitroApp.hooks.hook('response', ({ status, headers }, event) => {
    if (getRequestHeader(event, 'accept')?.includes('text/html')) {
      /* Safari keeps HTML in its cache unless caching is explicitly forbidden, and that HTML references chunks of a previous build. */
      headers.set('cache-control', 'no-cache, no-store, must-revalidate')
      return
    }
    /* An error is not cached: `immutable` on a chunk's 404 would lock in its absence for a year. */
    if (status >= 400 || headers.has('cache-control')) {
      return
    }
    const { pathname } = getRequestURL(event)
    if (deployGuard.immutablePrefixes.some((prefix) => pathname.startsWith(prefix))) {
      headers.set('cache-control', 'public, max-age=31536000, immutable')
    } else {
      headers.set('cache-control', pathname.startsWith('/api/') ? 'no-store' : 'no-cache, must-revalidate')
    }
  })
})
