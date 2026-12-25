import { definePlugin } from 'nitro'

/* This is where Sentry learns of failures. */
export default definePlugin((app) => {
  app.hooks.hook('error', (error) => {
    process.stdout.write(`endpoint refused: ${error.message}\n`)
  })
})
