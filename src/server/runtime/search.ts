import { definePlugin } from 'nitro'

import { policy } from '#nuxt-stack/search'

import { hideFromSearch } from '../search.ts'

/* Обёртка `fetch`, как у защитных заголовков: запрет нужен и файлам, и ошибкам. */
export default definePlugin((nitroApp) => {
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const response = await fetch(request)
    hideFromSearch(response.headers, request.url, policy)
    return response
  }
})
