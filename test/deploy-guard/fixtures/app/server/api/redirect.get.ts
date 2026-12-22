import { defineHandler } from 'nuxt/server'

/* Заголовки такого ответа неизменяемы, как и у `return fetch(...)`. */
export default defineHandler(() => Response.redirect('http://example.com/', 302))
