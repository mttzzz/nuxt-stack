import { defineHandler, readBody } from 'nuxt/server'

/* An ordinary endpoint: reads the body into memory. */
export default defineHandler(async (event) => ({ length: JSON.stringify(await readBody(event)).length }))
