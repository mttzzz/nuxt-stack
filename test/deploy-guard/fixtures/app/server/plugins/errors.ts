import { definePlugin } from 'nitro'

/* Что дошло до хука `error`, то ушло бы в Sentry. */
export default definePlugin(({ hooks }) => {
  hooks.hook('error', (error) => {
    console.log(`[error-hook] ${String(error)}`)
  })
})
