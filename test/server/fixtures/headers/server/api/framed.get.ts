import { defineHandler } from 'nitro'

export default defineHandler(() => new Response('own', { headers: { 'x-frame-options': 'DENY' } }))
