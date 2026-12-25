import { watch } from 'vue'

import { isSaid, rememberSaid } from '../../errors/said.ts'
import { isRead } from '../../request-kind.ts'
import { sessionProblem, type UnavailableKind, unavailableKind } from '../session-problem.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/* Столько ждём слов самого действия: ответ ещё дочитывают и разбирают, а человек такой паузы не заметит. */
const OWN_WORDS_MS = 300

export interface SessionHandlers {
  /**
   * Сервис временно недоступен, и действие человека не прошло, а страница об этом промолчала: назвала отказ словами `createFailureText` —
   * не приходит. Сессия, скорее всего, жива: вкладку не уводим, действие можно повторить. О чтениях не приходит: о них говорит сам экран, а
   * читают вкладки и без человека.
   */
  unavailable: (kind: UnavailableKind) => void
  /**
   * Человек был вошедшим, а сессии больше нет — по любой причине: отозвана, истекла, пользователя удалили, вышли в соседней вкладке. Выход в
   * этой вкладке — такая же потеря: отличить его может только проект, своим флагом. Гостю не приходит; вошёл снова и потерял опять — придёт
   * ещё раз.
   */
  ended: () => void
}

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
 * для него `sessionProblem` и `unavailableKind`.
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
  async function check(response: Response): Promise<void> {
    await session.value.refetch()
    if (isReadFailure(await whenAnswered(session, { fresh: true }))) sayUnlessSaid(response, 'session')
  }

  /* Действие назовёт свой отказ само, и точнее: «неизвестно, выполнилось ли». Ждём этих слов и говорим, только если их нет. Записи, ушедшие
     вместе, — одно действие: назван отказ одной, об остальных молчим. */
  const refused = new Set<Response>()
  function sayUnlessSaid(response: Response, kind: UnavailableKind): void {
    refused.add(response)
    setTimeout(() => {
      const together = [...refused]
      refused.delete(response)
      if (!together.some(isSaid)) unavailable(kind)
      for (const each of together) rememberSaid(each)
    }, OWN_WORDS_MS)
  }

  async function inspect(response: Response, wasRead: boolean): Promise<void> {
    const body = await jsonOf(response)
    const kind = unavailableKind(response.status, body)
    if (kind !== undefined) {
      if (!wasRead) sayUnlessSaid(response, kind)
    } else if (sessionProblem(response.status, body) === 'ended' && isSignedIn(session.value)) {
      /* Отказ приходит пачкой, а каждое новое чтение отменяло бы предыдущее. Гостю перечитывать нечего: для него 401 — не новость. */
      checking ??= check(response).finally(() => {
        checking = undefined
      })
      await checking
    }
  }

  async function watched(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await original(input, init)
    if ((response.status === 401 || response.status === 503) && isOurApi(input, response)) {
      await inspect(response, isRead(input, init))
    }
    return response
  }
  globalThis.fetch = Object.assign(watched, original)
}
