import { defineMiddleware } from 'nitro'

/* С любого другого адреса портал уводит на свой: так живут проекты, у которых адрес менялся. */
export default defineMiddleware(({ req, url }) => {
  const { FIXTURE_FLAWS: flaws = '', FIXTURE_ORIGIN: own } = process.env
  const asked = `${req.headers.get('x-forwarded-proto') ?? ''}://${req.headers.get('host') ?? ''}`
  return !flaws.includes('canonical') || asked === own ? undefined : Response.redirect(own + url.pathname, 301)
})
