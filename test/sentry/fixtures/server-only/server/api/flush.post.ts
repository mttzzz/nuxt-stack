import { flush } from '@sentry/bun'
import { defineHandler } from 'nuxt/server'

/* Всё, что сервер успел поймать, к ответу уже у приёмника. */
export default defineHandler(async () => ({ drained: await flush(5000) }))
