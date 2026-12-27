/* The routes of `/api/telegram/link`, method, path and the name of the handler. A file of its own: the module reads it in projects that
   have no `drizzle-orm`, which the handlers need. */

export const ROUTES = [
  ['GET', '', 'state'],
  ['DELETE', '', 'disconnect'],
  ['POST', '/invite', 'invite'],
  ['POST', '/trial', 'trial'],
  ['POST', '/webhook', 'webhook'],
] as const satisfies readonly (readonly [method: 'GET' | 'POST' | 'DELETE', path: string, name: string])[]

export type RouteName = (typeof ROUTES)[number][2]
