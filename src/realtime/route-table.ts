/* The routes of `/api/realtime`, method, path and the name of the handler. A file of its own: the build and the walk of `accessTable` read
   it without the handlers. */

export const REALTIME_ROUTE = '/api/realtime'

export const ROUTES = [
  ['GET', '/token', 'token'],
  ['POST', '/item', 'item'],
] as const satisfies readonly (readonly [method: 'GET' | 'POST', path: string, name: string])[]

export type RouteName = (typeof ROUTES)[number][2]
