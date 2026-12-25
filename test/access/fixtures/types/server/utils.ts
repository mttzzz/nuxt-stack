import { allows, type PermissionKey, permissionCatalog } from '@mttzzz/nuxt-stack/access'
import {
  authorize,
  defineProtectedEventHandler,
  protect,
  type ProtectedEvent,
  readSession,
} from '@mttzzz/nuxt-stack/access/server'
import { withSession } from '@mttzzz/nuxt-stack/test/access'
import type { H3Event } from 'nitro/h3'
import {
  defineHandler,
  getQuery,
  getRequestIP,
  getRouterParam,
  readBody,
  type RequestEvent,
  setCookie,
  setResponseStatus,
} from 'nuxt/server'

import { abilities } from '~~/shared/utils/abilities'
import { viewBankAccounts } from '~~/shared/utils/abilities/bank-accounts'
import { editPartner, movePartner, ownPartner, viewPartner } from '~~/shared/utils/abilities/partners'
import { viewPeople, viewUsers } from '~~/shared/utils/abilities/users'

/* `nuxt/server` helpers accept the wrapper's event, and a project helper accepts either of the two. */
async function draftOf(event: ProtectedEvent): Promise<{ id: string | undefined }> {
  await readBody(event)
  getQuery(event)
  getRequestIP(event)
  setCookie(event, 'draft', '1')
  setResponseStatus(event, 201)
  return { id: getRouterParam(event, 'id', { decode: true }) }
}
const idOf = (event: RequestEvent): string | undefined => event.context.user?.id
/* The h3 event is a separate type: Nitro plugins and middleware see it. */
export const adminOf = (event: H3Event): string | null | undefined => event.context.session?.impersonatedBy

export const plain = defineProtectedEventHandler(viewPeople, draftOf)
export const composed = defineProtectedEventHandler(viewUsers, (event) => {
  authorize(event, editPartner, 'p1')
  authorize(event, movePartner, 'p1', 'p2')
  authorize(event, viewPartner)
  // @ts-expect-error -- the argument is required
  authorize(event, editPartner)
  // @ts-expect-error -- there are two arguments
  authorize(event, movePartner, 'p1')
  return idOf(event)
})

/* An optional argument is no problem for a handler; a required one has nowhere to come from. */
export const optional = defineProtectedEventHandler(viewPartner, () => true)
// @ts-expect-error -- the ability needs a partner
export const required = defineProtectedEventHandler(editPartner, () => true)

/* The project's own wrapper works on either event. */
export const own = defineHandler(async (event) => (await protect(event, viewUsers)).context.user.name)

/* Outside the wrapper there is no user. */
export function unprotected(event: H3Event, portable: RequestEvent): void {
  // @ts-expect-error -- sign-in is not checked
  authorize(event, viewUsers)
  // @ts-expect-error -- sign-in is not checked
  authorize(portable, viewUsers)
  // @ts-expect-error -- someone who is not signed in does not have the field
  process.stdout.write(event.context.user.id)
}

export async function socket(headers: Headers): Promise<string> {
  const state = await readSession(headers)
  // @ts-expect-error -- not every state has a user
  process.stdout.write(state.user.id)
  return state.status === 'user' ? state.user.id : state.status
}

export const checks = (user: ProtectedEvent['context']['user']): boolean[] => [
  allows(viewBankAccounts, user),
  allows(viewBankAccounts, null),
  allows(movePartner, user, 'a', 'b'),
  // @ts-expect-error -- the argument is an object, not a string
  allows(ownPartner, user, 'p1'),
]

/* Only permissions go into the catalog and roles: a composite ability and a check with an argument do not. */
export const keys: PermissionKey[] = permissionCatalog(abilities).map(({ key }) => key)
export const grants: PermissionKey[] = ['viewUsers', 'editAnyPartner', 'viewBankAccounts']
// @ts-expect-error -- «any of the permissions» is not granted
export const composite: PermissionKey = 'viewPeople'
// @ts-expect-error -- a check with an argument is not granted
export const checked: PermissionKey = 'editPartner'

const EVENT: RequestEvent = {
  req: new Request('http://localhost/'),
  url: new URL('http://localhost/'),
  res: { headers: new Headers() },
  context: {},
}
const USER = { id: 'u1', name: 'Имя', permissions: [], adminFor: [] }
export const unit = [
  plain(withSession(EVENT, { user: USER })),
  own(withSession(EVENT, { user: USER, session: { impersonatedBy: 'admin' } })),
  plain(withSession(EVENT, 'guest')),
  // @ts-expect-error -- the project's user, not just any object
  plain(withSession(EVENT, { user: { id: 'u1' } })),
]
