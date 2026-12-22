import { type MaybeRefOrGetter, toValue, watch } from 'vue'

import { currentAccess, isSignedIn } from './store.ts'
import { waitForSession } from './wait-for-session.ts'

/* ВХОД И ВОЗВРАТ ТУДА, КУДА ЧЕЛОВЕК ШЁЛ. Адрес возврата едет в `?redirect=` страницы входа. */

const SIGN_IN_PATH = '/auth/signin'
/* Как её узнаёт роутер: регистр и косая черта в конце не важны. */
const SIGN_IN_PAGE = /^\/auth\/signin\/?$/iu

/* `//хост`, `/\хост` и то же с пробельным символом между ними браузер читает как чужой адрес. */
const OWN_PATH = /^\/(?![/\\\s])/u

type Query = Readonly<Record<string, unknown>>

/** Аргументы `navigateTo`. Сам пакет его не зовёт: `nuxt/app` грузится только в сборке, а middleware и страницу входа тестируют и без неё. */
export type SignInTarget = [to: string | { path: string; query: { redirect: string } }, options?: { replace: boolean }]

/** Куда вернуть человека после входа: значение `?redirect=`, если это адрес внутри приложения, иначе — главная. Страница входа — тоже
 *  главная: возврат на неё замкнул бы круг. */
export function returnPath(value: unknown): string {
  if (typeof value !== 'string' || !OWN_PATH.test(value)) return '/'
  return SIGN_IN_PAGE.test(value.replace(/[?#].*$/su, '')) ? '/' : value
}

/* Подписанный запрос провайдера OAuth из Better Auth: страница входа — шаг чужого подключения, и дальше ведёт ответ сервера. */
const isOAuthStep = (query: Query): boolean => typeof query.sig === 'string'

const returnTarget = (query: Query): SignInTarget => [returnPath(query.redirect), { replace: true }]

/**
 * Для глобального middleware проекта: куда увести с `to`, или `undefined` — страница открывается. Гостя ведёт на вход с адресом возврата,
 * вошедшего со страницы входа — по этому адресу. `required: false` — страница открыта всем, и сессии она не ждёт; страница входа открыта
 * всегда. На сервере — всегда `undefined`: сессию знает браузер.
 */
export async function signInRedirect(
  to: { path: string; fullPath: string; query: Query },
  { required = true }: { required?: boolean } = {},
): Promise<SignInTarget | undefined> {
  if (import.meta.server) return undefined
  if (SIGN_IN_PAGE.test(to.path)) {
    if (isOAuthStep(to.query)) return undefined
    return (await waitForSession({ required: false })) ? returnTarget(to.query) : undefined
  }
  if (!required || (await waitForSession({ required: true }))) return undefined
  return [to.fullPath === '/' ? SIGN_IN_PATH : { path: SIGN_IN_PATH, query: { redirect: to.fullPath } }]
}

export interface SignInReturn {
  /** `useRoute()` страницы входа. */
  route: { readonly query: Query }
  /** `navigateTo`. */
  navigate: (...target: SignInTarget) => unknown
  /** Форма занята своим входом: он уводит сам, и второй переход ему помешал бы. */
  busy: MaybeRefOrGetter<boolean>
}

/**
 * Для страницы входа. Возвращает переход туда, куда человек шёл: его зовут после ответа на свой вход. И зовёт его само, когда человек вошёл в
 * соседней вкладке: Better Auth перечитывает сессию, и форма уже не нужна. На шаге OAuth не уводит никуда.
 */
export function useSignInReturn({ route, navigate, busy }: SignInReturn): () => Promise<void> {
  let isLeaving = false

  async function leave(): Promise<void> {
    if (isOAuthStep(route.query)) return
    isLeaving = true
    await navigate(...returnTarget(route.query))
  }

  if (import.meta.server) return leave
  const { session } = currentAccess()
  /* `immediate`: войти могли и пока грузился чанк этой страницы. */
  watch(
    () => isSignedIn(session.value) && !toValue(busy),
    (isFormObsolete) => {
      if (!isFormObsolete) isLeaving = false
      else if (!isLeaving) void leave()
    },
    { immediate: true },
  )
  return leave
}
