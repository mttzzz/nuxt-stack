import { definePlugin } from 'nitro'
import { useServerHooks } from 'nuxt/server'

/* A script that the project itself appends to the finished document. */
export default definePlugin(() => {
  useServerHooks().hook('render:document', (document) => {
    document.html = document.html.replace('</body>', '<script src="/foreign.js?from=project"></script></body>')
  })
})
