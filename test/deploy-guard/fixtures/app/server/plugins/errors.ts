import { definePlugin } from 'nitro'

/* Whatever reaches the `error` hook would have gone to Sentry. */
export default definePlugin(({ hooks }) => {
  hooks.hook('error', (error) => {
    console.log(`[error-hook] ${String(error)}`)
  })
})
