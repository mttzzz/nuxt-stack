import { definePlugin } from 'nitro'

import { policy } from '#nuxt-stack/headers'

import { applyHeaders } from '../headers.ts'

/* Обёртка `fetch`, а не хук `response`: хуки плагинов проекта идут внутри него, и заголовок «если его ещё нет» из них тоже главнее. */
export default definePlugin((nitroApp) => {
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const response = await fetch(request)
    applyHeaders(response.headers, policy, import.meta.dev)
    return response
  }
})
