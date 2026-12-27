/* The routes of `/api/avatars`, method, path and the name of the handler. A file of its own: the module reads it in projects that have no
   `drizzle-orm`, which the handlers need. */

export const ROUTES = [
  ['GET', '/:file', 'file'],
  ['PUT', '/mine', 'upload'],
  ['DELETE', '/mine', 'remove'],
  ['PUT', '/of/:owner', 'uploadOf'],
  ['DELETE', '/of/:owner', 'removeOf'],
] as const satisfies readonly (readonly [method: 'GET' | 'PUT' | 'DELETE', path: string, name: string])[]

export type RouteName = (typeof ROUTES)[number][2]
