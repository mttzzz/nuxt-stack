import { defineHandler, getCookie } from 'nitro/h3'

export default defineHandler((event) => ({ email: getCookie(event, 'session') ?? null }))
