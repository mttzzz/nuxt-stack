import { defineHandler } from 'nitro/h3'

export default defineHandler(
  () => new Response('<!doctype html><p>другая страница</p>', { headers: { 'content-type': 'text/html' } }),
)
