import { defineHandler } from 'nitro/h3'

/* A page outside the app: leaving for it and pressing “Back” go through the back/forward cache. */
export default defineHandler(
  () => new Response('<!doctype html><p>другая страница</p>', { headers: { 'content-type': 'text/html' } }),
)
