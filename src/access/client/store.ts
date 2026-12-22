import { type Ref, watch } from 'vue'

import { abilitiesByName, type NamedAbilities } from '../by-name.ts'
import type { Abilities, Ability, SessionUser } from '../index.ts'
import { isUser } from '../user.ts'
import { fatalError } from './fatal-error.ts'

/* ВХОД И ПРАВА ВКЛАДКИ. Состояние — на модуль: приложение на документ одно, а на стор сессии плагин подписан один раз. Подписка на
   каждое ожидание жила бы вечно: вне компонента её никто не снимет. */

/** Стор сессии Better Auth — то, что отдаёт `useSession()`. */
export interface SessionStore {
  readonly data: unknown
  readonly error: unknown
  /** Данных нет, ответа ещё ждём. */
  readonly isPending: boolean
  /** Идёт чтение, а в `data` — прежний ответ. */
  readonly isRefetching: boolean
  readonly refetch: () => Promise<unknown>
}

type SessionRef = Readonly<Ref<SessionStore>>

interface Access {
  session: SessionRef
  abilities: NamedAbilities
}

let access: Access | undefined

/** Говорит `can`, `<Can>`, гейту страниц и `waitForSession`, кто вошёл и какие в проекте есть способности. Зовут один раз, в плагине
 *  `*.client.ts`: на сервере состояние модуля было бы общим у всех посетителей. */
export function provideAccess({ session, abilities }: { session: SessionRef; abilities: Abilities }): void {
  if (import.meta.server) {
    throw new Error('[nuxt-stack] provideAccess — только для браузера: назовите плагин *.client.ts')
  }
  access = { session, abilities: abilitiesByName(abilities) }
}

export function currentAccess(): Access {
  if (access === undefined) {
    throw fatalError(500, '[nuxt-stack] права не подключены: нужен provideAccess({ session, abilities }) в плагине')
  }
  return access
}

/** Способность по имени; неизвестное имя — ошибка, а не «можно». */
export function abilityNamed(name: string): Ability<unknown[]> {
  const found = currentAccess().abilities.get(name)
  if (found === undefined) throw fatalError(500, `[nuxt-stack] способности «${name}» в списке проекта нет`)
  return found.ability
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

export function userOf({ data }: SessionStore): SessionUser | null {
  const user = field(data, 'user')
  return isUser(user) ? user : null
}

export const isSignedIn = (store: SessionStore): boolean =>
  Boolean(field(store.data, 'session')) && userOf(store) !== null

/** Прочитать не удалось — сервер или сеть не ответили. 401 — это ответ: сессии нет. Данные при сбое остаются прежние. */
export const isReadFailure = ({ error }: SessionStore): boolean =>
  error !== null && error !== undefined && field(error, 'status') !== 401

const isAnswered = (store: SessionStore, fresh: boolean): boolean => !store.isPending && !(fresh && store.isRefetching)

/**
 * Ждёт ответа о сессии. `{ data: null, error: null, isPending: true }` — ответа ещё нет: так выглядит стор и после `refetch()`, чьё чтение
 * перебило другое (возврат во вкладку, сеть, соседняя вкладка). `fresh` — прежние данные не годятся, нужен ответ идущего чтения.
 */
export function whenAnswered(session: SessionRef, { fresh }: { fresh: boolean }): Promise<SessionStore> {
  if (isAnswered(session.value, fresh)) return Promise.resolve(session.value)
  return new Promise((resolve) => {
    watch(
      () => isAnswered(session.value, fresh),
      () => {
        /* Сам ответ, а не то, что в сторе окажется к продолжению `await`: там могло начаться новое чтение. */
        resolve(session.value)
      },
      { once: true, flush: 'sync' },
    )
  })
}
