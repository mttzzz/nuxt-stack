import { defineHandler, readBody } from 'nuxt/server'

/* Обычная ручка: складывает тело в память. */
export default defineHandler(async (event) => ({ length: JSON.stringify(await readBody(event)).length }))
