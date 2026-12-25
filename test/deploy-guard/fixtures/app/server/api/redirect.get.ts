import { defineHandler } from 'nuxt/server'

/* The headers of such a response are immutable, as with `return fetch(...)`. */
export default defineHandler(() => Response.redirect('http://example.com/', 302))
