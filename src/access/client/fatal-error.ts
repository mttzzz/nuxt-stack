/**
 * An error for which Nuxt shows its error page: it carries `statusCode` and `fatal` over from what was thrown. Without `fatal`, an error of
 * navigation by a link would vanish silently: RouterLink swallows it. Not `createError`: `nuxt/app` loads only in a build, and components
 * with `can` are also tested without it.
 */
export function fatalError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode, fatal: true })
}
