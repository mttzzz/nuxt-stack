import type { RendererPlugin } from 'nuxt/server'

export default (({ hooks }) => {
  hooks.hook('render:html', (html) => {
    html.bodyAppend.push('<script src="/foreign.js?from=module"></script>')
  })
}) satisfies RendererPlugin
