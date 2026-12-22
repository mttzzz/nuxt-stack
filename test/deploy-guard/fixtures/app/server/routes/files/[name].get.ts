import { defineHandler } from 'nuxt/server'

/* Свой маршрут под неизменяемым префиксом: так проект отдаёт файлы прежних сборок. */
export default defineHandler((event) =>
  event.url.pathname.endsWith('/font.woff2') ? new Response('font') : new Response('', { status: 404 }),
)
