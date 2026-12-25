import { getRouteRules, type RendererPlugin } from 'nuxt/server'

import { bodyClose, head } from '#nuxt-stack/inline-scripts'

/* Перед первым, что страница грузит, но после её кодировки: она обязана стоять в первом килобайте. */
const FIRST_RESOURCE = /<(?:script|link|style)\b|$/u

export default (({ hooks }) => {
  hooks.hook('render:html', (html, { event }) => {
    /* Приложение на эту страницу не приедет: сторожить и ускорять нечего. */
    if (getRouteRules(event).noScripts) return
    html.head = [html.head.join('').replace(FIRST_RESOURCE, (tag) => head + tag)]
    html.bodyAppend.push(bodyClose)
  })
}) satisfies RendererPlugin
