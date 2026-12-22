import { watch } from 'vue'

import { sessionProblem } from '../session-problem.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/** `session` — приложение не смогло прочитать сессию, `gateway` — до приложения запрос не дошёл. */
export type UnavailableKind = 'session' | 'gateway'

export interface SessionHandlers {
  /** Сервис временно недоступен. Сессия, скорее всего, жива: вкладку не уводим, действие можно повторить. */
  unavailable: (kind: UnavailableKind) => void
  /**
   * Человек был вошедшим, а сессии больше нет — по любой причине: отозвана, истекла, пользователя удалили, вышли в соседней вкладке. Выход в
   * этой вкладке — такая же потеря: отличить его может только проект, своим флагом. Гостю не приходит; вошёл снова и потерял опять — придёт
   * ещё раз.
   */
  ended: () => void
}

/* Наш отказ — конверт Nitro с числом статуса; у ответа шлюза (текст, HTML, пустое тело) его нет. */
const isOurEnvelope = (body: unknown): boolean =>
  typeof body === 'object' &&
  body !== null &&
  (('statusCode' in body && typeof body.statusCode === 'number') ||
    ('status' in body && typeof body.status === 'number'))

/* Адрес того, кто ответил: после редиректа это может быть хранилище, а не мы. У ответа, собранного руками, его нет. `/api/auth/**` — ручки
   самого Better Auth, их отказы разбирает его клиент. */
function isOurApi(input: RequestInfo | URL, response: Response): boolean {
  const { href, origin } = globalThis.location
  const requested = input instanceof Request ? input.url : input
  const url = new URL(response.url || requested, href)
  return url.origin === origin && /^\/api\/(?!auth(?:\/|$))/u.test(url.pathname)
}

/* Копия: оригинал читает вызвавший код. */
const jsonOf = (response: Response): Promise<unknown> =>
  response
    .clone()
    .json()
    .catch(() => undefined)

/**
 * Следит за стором сессии и за ответами нашего API; что узнал из ответа, сообщает раньше, чем его получит вызвавший код. Оборачивает
 * `globalThis.fetch`, а не `$fetch`: автоимпорт `$fetch` захвачен до плагинов, а `fetch` все берут в момент запроса. XMLHttpRequest — мимо:
 * для него `sessionProblem`.
 */
export function watchSession({ unavailable, ended }: SessionHandlers): void {
  const { session } = currentAccess()
  const { fetch: original } = globalThis
  let wasSignedIn = isSignedIn(session.value)
  let checking: Promise<void> | undefined

  /* Ожидание и сбой чтения — не ответы: вышедшим по ним никого не считаем. `sync` — чтобы обработчик отработал раньше, чем код, чей отказ
     и заставил перечитать сессию, получит свой ответ. */
  watch(
    () => session.value,
    (store) => {
      if (store.isPending || isReadFailure(store)) return
      const isLost = wasSignedIn && !isSignedIn(store)
      wasSignedIn = isSignedIn(store)
      if (isLost) ended()
    },
    { flush: 'sync' },
  )

  /* Сам отказ ничего не решает: он мог опоздать, и сессия уже другая. Решает новое чтение, а потерю увидит наблюдение выше. */
  async function check(): Promise<void> {
    await session.value.refetch()
    if (isReadFailure(await whenAnswered(session, { fresh: true }))) unavailable('session')
  }

  async function inspect(response: Response): Promise<void> {
    const body = await jsonOf(response)
    const problem = sessionProblem(response.status, body)
    if (problem === 'unavailable') {
      unavailable('session')
    } else if (response.status === 503 && !isOurEnvelope(body)) {
      unavailable('gateway')
    } else if (problem === 'ended' && isSignedIn(session.value)) {
      /* Отказ приходит пачкой, а каждое новое чтение отменяло бы предыдущее. Гостю перечитывать нечего: для него 401 — не новость. */
      checking ??= check().finally(() => {
        checking = undefined
      })
      await checking
    }
  }

  async function watched(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await original(input, init)
    if ((response.status === 401 || response.status === 503) && isOurApi(input, response)) await inspect(response)
    return response
  }
  globalThis.fetch = Object.assign(watched, original)
}
