import { getRouteRules, type RendererPlugin } from 'nuxt/server'

import { bodyClose, head } from '#nuxt-stack/inline-scripts'

/* Before the first thing the page loads, but after its encoding declaration: that one must be within the first kilobyte. */
const FIRST_RESOURCE = /<(?:script|link|style)\b|$/u

export default (({ hooks }) => {
  hooks.hook('render:html', (html, { event }) => {
    /* The app will not reach this page: there is nothing to guard or speed up. */
    if (getRouteRules(event).noScripts) return
    html.head = [html.head.join('').replace(FIRST_RESOURCE, (tag) => head + tag)]
    html.bodyAppend.push(bodyClose)
  })
}) satisfies RendererPlugin
