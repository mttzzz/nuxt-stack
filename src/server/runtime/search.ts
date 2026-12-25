import { definePlugin } from 'nitro'

import { policy } from '#nuxt-stack/search'

import { hideFromSearch } from '../search.ts'

/* A `fetch` wrapper, as for the security headers: files and errors need the ban too. */
export default definePlugin((nitroApp) => {
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const response = await fetch(request)
    hideFromSearch(response.headers, request.url, policy)
    return response
  }
})
