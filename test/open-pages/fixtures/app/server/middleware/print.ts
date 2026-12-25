import { defineMiddleware } from 'nitro/h3'

/* Страница без скриптов сама по себе, без `openPages`. Не правилом в nuxt.config.ts: от него Nuxt кладёт подсказки на каждую страницу, и
   сравнивать сборки было бы не с чем. */
export default defineMiddleware(({ context, url }) => {
  if (url.pathname === '/print') context.routeRules = { ...context.routeRules, noScripts: true }
})
