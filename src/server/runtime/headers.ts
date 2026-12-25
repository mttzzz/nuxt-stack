import { definePlugin } from 'nitro'

import { policy } from '#nuxt-stack/headers'

import { applyHeaders } from '../headers.ts'

/* A `fetch` wrapper, not a `response` hook: the project's plugin hooks run inside it, so the "if not
   already set" header from them takes precedence too. */
export default definePlugin((nitroApp) => {
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const response = await fetch(request)
    applyHeaders(response.headers, policy, import.meta.dev)
    return response
  }
})
