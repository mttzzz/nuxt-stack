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

/* Помощники `nuxt/server` принимают событие обёртки, а помощник проекта — любое из двух. */
async function draftOf(event: ProtectedEvent): Promise<{ id: string | undefined }> {
  await readBody(event)
  getQuery(event)
  getRequestIP(event)
  setCookie(event, 'draft', '1')
  setResponseStatus(event, 201)
  return { id: getRouterParam(event, 'id', { decode: true }) }
}
const idOf = (event: RequestEvent): string | undefined => event.context.user?.id
/* Событие h3 — отдельный тип: его видят плагины и middleware Nitro. */
export const adminOf = (event: H3Event): string | null | undefined => event.context.session?.impersonatedBy

export const plain = defineProtectedEventHandler(viewPeople, draftOf)
export const composed = defineProtectedEventHandler(viewUsers, (event) => {
  authorize(event, editPartner, 'p1')
  authorize(event, movePartner, 'p1', 'p2')
  authorize(event, viewPartner)
  // @ts-expect-error -- аргумент обязателен
  authorize(event, editPartner)
  // @ts-expect-error -- аргументов два
  authorize(event, movePartner, 'p1')
  return idOf(event)
})

/* Необязательный аргумент ручке не мешает, обязательный взять неоткуда. */
export const optional = defineProtectedEventHandler(viewPartner, () => true)
// @ts-expect-error -- способности нужен партнёр
export const required = defineProtectedEventHandler(editPartner, () => true)

/* Своя обёртка проекта — на любом из событий. */
export const own = defineHandler(async (event) => (await protect(event, viewUsers)).context.user.name)

/* Вне обёртки пользователя нет. */
export function unprotected(event: H3Event, portable: RequestEvent): void {
  // @ts-expect-error -- вход не проверен
  authorize(event, viewUsers)
  // @ts-expect-error -- вход не проверен
  authorize(portable, viewUsers)
  // @ts-expect-error -- поля нет у того, кто не вошёл
  process.stdout.write(event.context.user.id)
}

export async function socket(headers: Headers): Promise<string> {
  const state = await readSession(headers)
  // @ts-expect-error -- пользователь есть не у каждого
  process.stdout.write(state.user.id)
  return state.status === 'user' ? state.user.id : state.status
}

export const checks = (user: ProtectedEvent['context']['user']): boolean[] => [
  allows(viewBankAccounts, user),
  allows(viewBankAccounts, null),
  allows(movePartner, user, 'a', 'b'),
  // @ts-expect-error -- аргумент — объект, а не строка
  allows(ownPartner, user, 'p1'),
]

/* В каталог и в роли — только права: составная способность и проверка с аргументом туда не входят. */
export const keys: PermissionKey[] = permissionCatalog(abilities).map(({ key }) => key)
export const grants: PermissionKey[] = ['viewUsers', 'editAnyPartner', 'viewBankAccounts']
// @ts-expect-error -- «любое из прав» не выдают
export const composite: PermissionKey = 'viewPeople'
// @ts-expect-error -- проверку с аргументом не выдают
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
  // @ts-expect-error -- пользователь проекта, а не любой объект
  plain(withSession(EVENT, { user: { id: 'u1' } })),
]
