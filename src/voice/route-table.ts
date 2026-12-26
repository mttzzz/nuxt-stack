/* The routes of `/api/voice`, method, path and the name of the handler. A file of its own: the module reads it in projects that have neither
   `drizzle-orm` nor `zod`, which the handlers need. */

export const ROUTES = [
  ['GET', '', 'summary'],
  ['GET', '/news', 'news'],
  ['POST', '/seen', 'seen'],
  ['GET', '/messages', 'messages'],
  ['POST', '/messages', 'send'],
  ['POST', '/messages/:id/replies', 'reply'],
  ['POST', '/messages/read', 'read'],
  ['POST', '/files', 'ticket'],
  ['PUT', '/files', 'relay'],
  ['GET', '/files/:id/:index', 'file'],
  ['GET', '/inbox', 'inbox'],
  ['POST', '/inbox/:id/take', 'take'],
  ['POST', '/inbox/:id/answer', 'answer'],
  ['POST', '/inbox/:id/done', 'done'],
  ['GET', '/announcements', 'launches'],
  ['POST', '/announcements', 'launch'],
  ['POST', '/announcements/:id/withdraw', 'withdraw'],
  ['POST', '/announcements/:id/shown', 'shown'],
] as const satisfies readonly (readonly [method: 'GET' | 'POST' | 'PUT', path: string, name: string])[]

export type RouteName = (typeof ROUTES)[number][2]
