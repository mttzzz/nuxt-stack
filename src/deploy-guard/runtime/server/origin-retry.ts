import { type RendererPlugin, useRuntimeConfig } from 'nuxt/server'

import { RETRY_MARKER_IN_SEARCH } from '../../retry-marker.ts'

/* The auto-retry goes another way. For some clients the route to the CDN fails (corporate proxy, ISP) while
   the route to the app itself works, and a retry with the same URLs would fail forever. So a document with the
   `sdg-retry` marker references assets on its own origin.

   The ready HTML is edited: the renderer takes asset URLs from the shared config, and also caches the entry
   URL for the import map, and Nuxt has no built-in per-request `cdnURL`. The browser then loads the chunks
   itself from the same place as the entry. */
export default (({ hooks }) => {
  const { baseURL, buildAssetsDir, cdnURL } = useRuntimeConfig().app
  if (!cdnURL) {
    return
  }
  const fromCdn = cdnURL.replace(/\/$/, '') + buildAssetsDir
  const fromOrigin = baseURL.replace(/\/$/, '') + buildAssetsDir

  hooks.hook('render:document', (document, { event }) => {
    if (!RETRY_MARKER_IN_SEARCH.test(event.url.search)) {
      return
    }
    document.html = document.html
      .replaceAll(fromCdn, () => fromOrigin)
      /* `app.cdnURL` in the client config: `buildAssetsURL()` uses it to look up the build manifest. */
      .replaceAll(`,cdnURL:"${cdnURL}"`, ',cdnURL:""')
  })
}) satisfies RendererPlugin
