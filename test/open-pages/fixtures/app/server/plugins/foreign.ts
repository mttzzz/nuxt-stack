import { definePlugin } from 'nitro'
import { useServerHooks } from 'nuxt/server'

/* Скрипт, который проект дописывает в готовый документ сам. */
export default definePlugin(() => {
  useServerHooks().hook('render:document', (document) => {
    document.html = document.html.replace('</body>', '<script src="/foreign.js?from=project"></script></body>')
  })
})
