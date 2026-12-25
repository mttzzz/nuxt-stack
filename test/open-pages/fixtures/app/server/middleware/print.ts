import { defineMiddleware } from 'nitro/h3'

/* A page that has no scripts on its own, without `openPages`. Not as a rule in nuxt.config.ts: with it Nuxt puts
   hints on every page, and there would be nothing to compare the builds against. */
export default defineMiddleware(({ context, url }) => {
  if (url.pathname === '/print') context.routeRules = { ...context.routeRules, noScripts: true }
})
