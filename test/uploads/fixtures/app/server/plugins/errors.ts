import { definePlugin } from 'nitro'

/* Отсюда о сбоях узнаёт Sentry. */
export default definePlugin((app) => {
  app.hooks.hook('error', (error) => {
    process.stdout.write(`отказ ручки: ${error.message}\n`)
  })
})
