import { defineHandler, getRequestURL } from 'nuxt/server'

export default defineHandler((event) => fetch(new URL('/api/own', getRequestURL(event))))
