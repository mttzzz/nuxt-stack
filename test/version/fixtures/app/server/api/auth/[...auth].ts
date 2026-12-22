import { defineHandler } from 'nuxt/server'

export default defineHandler((event) => ({ auth: event.url.pathname }))
