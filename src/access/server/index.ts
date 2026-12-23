import { setUser } from '@sentry/bun'
import { defineHandler, type EventHandlerRequest, type EventHandlerWithFetch, type H3Event, HTTPError } from 'nitro/h3'

import { isUnstorableText } from '../../postgres/sql-state.ts'
import { createLogger } from '../../sentry/runtime/logger.ts'
import { deliberateHttpError } from '../../sentry/runtime/utils/http-error.ts'
import { requestUser } from '../../sentry/runtime/utils/request-user.ts'
import { type Ability, allows, type SessionUser } from '../index.ts'
import {
  SESSION_UNAVAILABLE,
  SESSION_UNAVAILABLE_MESSAGE,
  SESSION_UNAVAILABLE_RETRY_AFTER,
  UNAUTHORIZED,
} from '../session-problem.ts'
import {
  type AccessEvent,
  registerReader,
  type RequestSession,
  requestSession,
  responseHeaders,
  type SessionReader,
} from './session.ts'

export type { ReadFailure } from './failure.ts'
export {
  type AccessEvent,
  readSession,
  type RequestSession,
  type SessionRead,
  type SessionReader,
  type SessionState,
} from './session.ts'

/* ДОСТУП К РУЧКАМ. Сессию читает обёртка, а не хук `request`: ошибку хука Nitro глотает и пускает запрос дальше без пользователя, а
   ошибка обёртки — это ответ. Публичная ручка сессию не читает вовсе. */

/** Событие, у которого проверен вход. */
export type ProtectedEvent<Event extends AccessEvent = H3Event> = Event & {
  readonly context: { user: SessionUser; session: RequestSession }
}

const REFUSALS = {
  guest: { status: 401, code: UNAUTHORIZED, message: 'Требуется авторизация' },
  banned: { status: 403, code: 'ACCOUNT_BANNED', message: 'Ваш аккаунт заблокирован' },
  unavailable: { status: 503, code: SESSION_UNAVAILABLE, message: SESSION_UNAVAILABLE_MESSAGE },
}

/* Текст — в `message`: из `statusText` h3 вырезает кириллицу. `statusCode` в теле — явно: Nuxt добавляет его не при всех настройках, а
   вкладка по нему отличает наш отказ от ответа шлюза. */
function refusal({ status, code, message }: { status: number; code: string; message: string }): HTTPError {
  return new HTTPError({ status, message, data: { code }, body: { statusCode: status } })
}

/** Плагин Nitro (`server/plugins/session.ts`), который говорит обёрткам, как читать сессию. */
export function defineSessionPlugin(reader: SessionReader): () => void {
  return () => {
    registerReader(reader)
  }
}

/** Проверяет вход и кладёт пользователя в `event.context`; отказ — ошибка h3. Уже лежащему там пользователю не верит: его мог оставить
 *  старый плагин, который не знает о блокировке. */
export async function authenticate<Event extends AccessEvent>(event: Event): Promise<ProtectedEvent<Event>> {
  const state = await requestSession(event)
  const { user, session } = state.status === 'user' ? state : {}
  Object.assign(event.context, { user, session })
  if (state.status !== 'user') {
    if (state.status === 'unavailable') {
      for (const headers of responseHeaders(event)) headers.set('retry-after', SESSION_UNAVAILABLE_RETRY_AFTER)
    }
    throw refusal(REFUSALS[state.status])
  }
  setUser(requestUser(state.user))
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- оба поля заполнены выше */
  return event as ProtectedEvent<Event>
}

/** Второй шаг внутри ручки, когда право зависит от загруженного: `authorize(event, editPartner, partnerId)`. Нельзя — бросает 403. */
export function authorize<Args extends unknown[]>(
  event: { readonly context: { readonly user: SessionUser } },
  ability: Ability<Args>,
  ...args: Args
): void {
  if (!allows(ability, event.context.user, ...args)) {
    throw refusal({ status: 403, code: 'FORBIDDEN', message: ability.message })
  }
}

/** Проверяет вход и право — то же, что `defineProtectedEventHandler`, для своей обёртки проекта. */
export async function protect<Event extends AccessEvent>(
  event: Event,
  ability: Ability,
): Promise<ProtectedEvent<Event>> {
  const authenticated = await authenticate(event)
  authorize(authenticated, ability)
  return authenticated
}

const logger = createLogger('access')

/* Нулевой байт проходит `z.string()`, а Postgres его не хранит. Ловим отказ базы, а не ищем символ в каждом запросе: ввод бывает телом,
   адресом и именем файла. Строка в журнале — на случай, когда символ принёс не человек, а чужой API. */

/** Исполняет ручку; символ, которого база не хранит, — отказ 400, а не 500. В обёртках пакета уже есть, нужна своей поверх `protect`. */
export async function refuseUnstorable<Event extends AccessEvent, Result>(
  event: Event,
  handler: (event: Event) => Result | Promise<Result>,
): Promise<Result> {
  try {
    return await handler(event)
  } catch (error) {
    if (!isUnstorableText(error) || deliberateHttpError(error) !== undefined) throw error
    logger.info('база не хранит символ из запроса', { path: event.url?.pathname })
    throw refusal({ status: 400, code: 'BAD_REQUEST', message: 'Недопустимый символ в запросе' })
  }
}

type AccessHandler<Result> = EventHandlerWithFetch<EventHandlerRequest, Promise<Result>>

/* `defineHandler` — из `nitro/h3`: обёртка `nuxt/server` держит тело запроса в памяти до конца, и загрузке файла понадобилась бы своя.
   Тело читается один раз. */

/** Ручка для тех, у кого есть право. */
export function defineProtectedEventHandler<Result>(
  ability: Ability,
  handler: (event: ProtectedEvent) => Result | Promise<Result>,
): AccessHandler<Result> {
  return defineHandler(async (event) => refuseUnstorable(await protect(event, ability), handler))
}

/** Ручка для любого, кто вошёл: доступ решает сам ресурс. */
export function defineAuthenticatedEventHandler<Result>(
  handler: (event: ProtectedEvent) => Result | Promise<Result>,
): AccessHandler<Result> {
  return defineHandler(async (event) => refuseUnstorable(await authenticate(event), handler))
}

declare module 'nuxt/schema' {
  interface RequestEventContext {
    /** Под обёрткой `defineProtectedEventHandler` или `defineAuthenticatedEventHandler` есть всегда, вне её — никогда. */
    user?: SessionUser
    session?: RequestSession
  }
}

declare module 'h3' {
  interface H3EventContext {
    user?: SessionUser
    session?: RequestSession
  }
}
