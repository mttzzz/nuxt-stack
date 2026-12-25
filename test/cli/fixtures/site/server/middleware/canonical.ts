import { defineMiddleware } from 'nitro'

/* From any other address the portal redirects to its own: this is how projects whose address has changed behave. */
export default defineMiddleware(({ req, url }) => {
  const { FIXTURE_FLAWS: flaws = '', FIXTURE_ORIGIN: own } = process.env
  const asked = `${req.headers.get('x-forwarded-proto') ?? ''}://${req.headers.get('host') ?? ''}`
  return !flaws.includes('canonical') || asked === own ? undefined : Response.redirect(own + url.pathname, 301)
})
