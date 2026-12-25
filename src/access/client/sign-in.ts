import { type MaybeRefOrGetter, toValue, watch } from 'vue'

import { SIGN_IN_PAGE, SIGN_IN_PATH } from '../sign-in-page.ts'
import type { PageAccess } from '../types.ts'
import { openAfterPage } from './file-return.ts'
import { currentAccess, isSignedIn } from './store.ts'
import { waitForSession } from './wait-for-session.ts'

/* ВХОД И ВОЗВРАТ ТУДА, КУДА ЧЕЛОВЕК ШЁЛ. Адрес возврата едет в `?redirect=` страницы входа. */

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

/** Страница, которую человек увидит после входа; нет — уводит не приложение. */
export function pageAfterSignIn(query: Query): string | undefined {
  if (isOAuthStep(query)) return undefined
  const path = returnPath(query.redirect)
  return path.startsWith('/api/') ? '/' : path
}

/* Переход, которым человека отпускают со страницы входа. Ручка `/api/…` может ответить файлом (`Content-Disposition: attachment`): вкладка
   тогда никуда не уходит, и обновление скачало бы файл снова. Поэтому приложение идёт на главную, а когда она показана, адрес открывает
   сам браузер — пришедшая вместо файла страница всё равно её сменит. */
function leaveFor(query: Query): SignInTarget {
  const path = returnPath(query.redirect)
  if (!path.startsWith('/api/')) return [path, { replace: true }]
  openAfterPage(path)
  return ['/', { replace: true }]
}

/**
 * Для глобального middleware проекта: куда увести с `to`, или `undefined` — страница открывается. Гостя ведёт на вход с адресом возврата,
 * вошедшего со страницы входа — по этому адресу. Без входа открыты страница входа и страницы с `definePageMeta({ access: 'public' })`:
 * они сессии не ждут. `required` говорит это сам и главнее `access`. На сервере — всегда `undefined`: сессию знает браузер.
 */
export async function signInRedirect(
  to: { path: string; fullPath: string; query: Query; meta?: { readonly access?: PageAccess | undefined } },
  { required = to.meta?.access !== 'public' }: { required?: boolean } = {},
): Promise<SignInTarget | undefined> {
  if (import.meta.server) return undefined
  if (SIGN_IN_PAGE.test(to.path)) {
    if (isOAuthStep(to.query)) return undefined
    return (await waitForSession({ required: false })) ? leaveFor(to.query) : undefined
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
    await navigate(...leaveFor(route.query))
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
