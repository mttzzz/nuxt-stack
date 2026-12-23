import type { SessionUser } from '../index.ts'
import { isUser } from '../user.ts'
import { createFailureReporter, type ReadFailure, type ReportFailure } from './failure.ts'

/* СЕССИЯ ЗАПРОСА. Чтение регистрирует плагин при старте, а не импортируют обёртки: иначе в проекте получался бы цикл «ручка →
   экземпляр Better Auth → модуль пользователей → ручка». */

/** Сессия в контексте запроса. */
export interface RequestSession {
  id: string
  token: string
  /** Кто вошёл «как этот пользователь»; `null` — обычный вход. */
  impersonatedBy: string | null
}

export type SessionState =
  | { status: 'user'; user: SessionUser; session: RequestSession }
  | { status: 'guest' | 'banned' }
  /** Узнать, вошёл ли человек, сейчас нечем. Это не «не вошёл». */
  | { status: 'unavailable'; cause: unknown }

/** Ответ `auth.api.getSession({ headers, returnHeaders: true })`. Пользователь — любой объект: у Better Auth он расходится со строкой
 *  таблицы в мелочах, а совпадение с `SessionUser` обещает `customSession` проекта. */
export interface SessionRead {
  headers: Headers
  response: { user: object; session: { id: string; token: string; impersonatedBy?: string | null | undefined } } | null
}

export interface SessionReader {
  /** Ошибка со статусом 401 — сессии нет: её удалили во время продления. Любая другая — прочитать не удалось. */
  read: (headers: Headers) => Promise<SessionRead>
  isBanned?: (user: SessionUser) => boolean
  /** Свой журнал вместо строки в логе; зовут не чаще раза в минуту. */
  onReadFailure?: (failure: ReadFailure) => void
}

/** Всё, что проверкам нужно от события: подходят событие h3, событие `nuxt/server` и собранное руками в тесте. */
export interface AccessEvent {
  readonly req: { readonly headers: Headers }
  readonly url?: URL
  readonly res: { readonly headers: Headers; readonly errHeaders?: Headers }
  readonly context: object
}

interface Registered extends SessionReader {
  reportFailure: ReportFailure
}

let registered: Registered | undefined
const states = new WeakMap<object, Promise<SessionState>>()

export function registerReader(reader: SessionReader): void {
  registered = { ...reader, reportFailure: createFailureReporter(reader.onReadFailure) }
}

export const isReaderRegistered = (): boolean => registered !== undefined

/* Число у ошибок Better Auth лежит в `statusCode`: `status` там — строка. У остальных наоборот. */
const isUnauthorized = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (('statusCode' in error && error.statusCode === 401) || ('status' in error && error.status === 401))

async function read(headers: Headers, path?: string): Promise<{ state: SessionState; cookies: string[] }> {
  if (registered === undefined) {
    throw new Error('[nuxt-stack] читать сессию нечем: нужен плагин Nitro с defineSessionPlugin({ read })')
  }
  const { read: readHeaders, isBanned, reportFailure } = registered
  let found: SessionRead
  try {
    found = await readHeaders(headers)
  } catch (cause) {
    if (isUnauthorized(cause)) return { state: { status: 'guest' }, cookies: [] }
    reportFailure(cause, path)
    return { state: { status: 'unavailable', cause }, cookies: [] }
  }

  const { response } = found
  /* Без cookie: гостю чтение отдаёт только удаление мёртвой. Запрос с нею мог опоздать, и его ответ стёр бы новую, которую уже поставил
     вход или «вернуться из входа как». Мёртвую уберёт `/get-session`, им вкладка и проверяет конец сессии. */
  if (response === null || !isUser(response.user)) return { state: { status: 'guest' }, cookies: [] }
  const cookies = found.headers.getSetCookie()
  const { user, session } = response
  if (isBanned?.(user)) return { state: { status: 'banned' }, cookies }
  const { id, token, impersonatedBy = null } = session
  return { state: { status: 'user', user, session: { id, token, impersonatedBy } }, cookies }
}

/** Заголовки ответа: у события h3 их два набора — для ответа ручки и для отказа. */
export const responseHeaders = ({ res }: AccessEvent): Headers[] =>
  res.errHeaders === undefined ? [res.headers] : [res.headers, res.errHeaders]

/* Чтение продлевает сессию в базе, поэтому новая cookie обязана уйти с любым ответом вошедшему: иначе прежняя доживёт свой срок, и активного
   человека выбросит посреди работы. */
async function readFor(event: AccessEvent): Promise<SessionState> {
  const { state, cookies } = await read(event.req.headers, event.url?.pathname)
  for (const headers of responseHeaders(event)) {
    for (const cookie of cookies) headers.append('set-cookie', cookie)
  }
  return state
}

/** Сессия запроса; читается один раз на событие. */
export function requestSession(event: AccessEvent): Promise<SessionState> {
  const known = states.get(event) ?? readFor(event)
  states.set(event, known)
  return known
}

/** Сессия, которую назначил тест: до чтения дело не дойдёт. */
export function assignSession(event: AccessEvent, state: SessionState): void {
  states.set(event, Promise.resolve(state))
}

/** Кто пришёл с такими заголовками — для веб-сокета и других мест без обёртки. `unavailable` — не «вы не вошли»: сокет закрывают кодом
 *  1013, апгрейду отвечают 503. */
export async function readSession(headers: Headers): Promise<SessionState> {
  const { state } = await read(headers)
  return state
}
