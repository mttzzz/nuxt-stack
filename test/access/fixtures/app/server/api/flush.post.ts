import { flush } from '@sentry/bun'
import { defineHandler } from 'nitro/h3'

export default defineHandler(async () => ({ drained: await flush(5000) }))
