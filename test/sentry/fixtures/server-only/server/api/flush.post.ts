import { flush } from '@sentry/bun'
import { defineHandler } from 'nuxt/server'

/* Everything the server managed to capture is already at the receiver by the time of the response. */
export default defineHandler(async () => ({ drained: await flush(5000) }))
