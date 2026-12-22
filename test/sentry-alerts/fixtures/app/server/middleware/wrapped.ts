import { defineMiddleware } from 'nitro'
import { defineEventHandler } from 'nuxt/server'

/* Middleware проекта на `nuxt/server`: обёртка подменяет `event.req` прокси. Только по параметру, чтобы видеть ручку и без неё. */
const wrap = defineEventHandler(() => {})

export default defineMiddleware((event) => (event.url.searchParams.has('wrapped') ? wrap(event) : undefined))
