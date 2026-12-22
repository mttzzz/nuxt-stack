import { defineHandler } from 'nuxt/server'

export default defineHandler(() => new Response('ok', { headers: { 'cache-control': 'private, max-age=60' } }))
