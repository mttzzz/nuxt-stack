import { defineHandler } from 'nitro/h3'

/* Страница вне приложения: уход на неё и «Назад» проходят через back/forward cache. */
export default defineHandler(
  () => new Response('<!doctype html><p>другая страница</p>', { headers: { 'content-type': 'text/html' } }),
)
