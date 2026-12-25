import { type MaybeRefOrGetter, toValue, watch } from 'vue'

import { SIGN_IN_PAGE, SIGN_IN_PATH } from '../sign-in-page.ts'
import type { PageAccess } from '../types.ts'
import { openAfterPage } from './file-return.ts'
import { currentAccess, isSignedIn } from './store.ts'
import { waitForSession } from './wait-for-session.ts'

/* SIGN-IN AND RETURN TO WHERE THE PERSON WAS GOING. The return address travels in `?redirect=` of the sign-in page. */

/* The browser reads `//host`, `/\\host` and the same with a whitespace character between them as a foreign address. */
const OWN_PATH = /^\/(?![/\\\s])/u

type Query = Readonly<Record<string, unknown>>

/** `navigateTo` arguments. The package does not call it itself: `nuxt/app` loads only in a build,
 * and middleware and the sign-in page are also tested without it. */
export type SignInTarget = [to: string | { path: string; query: { redirect: string } }, options?: { replace: boolean }]

/** Where to return the person after sign-in: the `?redirect=` value if it is an address inside the application, otherwise the home page.
 *  The sign-in page also means the home page: returning to it would close a loop. */
export function returnPath(value: unknown): string {
  if (typeof value !== 'string' || !OWN_PATH.test(value)) return '/'
  return SIGN_IN_PAGE.test(value.replace(/[?#].*$/su, '')) ? '/' : value
}

/* A signed OAuth provider request from Better Auth: the sign-in page is a step of another party's
 * connection, and the server's response leads on. */
const isOAuthStep = (query: Query): boolean => typeof query.sig === 'string'

/** The page the person will see after sign-in; none means it is not the app that navigates away. */
export function pageAfterSignIn(query: Query): string | undefined {
  if (isOAuthStep(query)) return undefined
  const path = returnPath(query.redirect)
  return path.startsWith('/api/') ? '/' : path
}

/* The navigation that lets the person leave the sign-in page. An `/api/…` endpoint may respond with a file
   (`Content-Disposition: attachment`): the tab then goes nowhere, and a refresh would download the file again.
   So the app goes to the home page, and once it is shown, the browser itself opens the address: if a page
   arrives instead of a file, it will replace the home page anyway. */
function leaveFor(query: Query): SignInTarget {
  const path = returnPath(query.redirect)
  if (!path.startsWith('/api/')) return [path, { replace: true }]
  openAfterPage(path)
  return ['/', { replace: true }]
}

/**
 * For the project's global middleware: where to redirect from `to`, or `undefined` if the page opens. A guest
 * is sent to sign-in with the return address, a signed-in person on the sign-in page is sent to that address.
 * Open without sign-in: the sign-in page and pages with `definePageMeta({ access: 'public' })`: they do not
 * wait for the session. `required` states this itself and overrides `access`. On the server it is always
 * `undefined`: the browser knows the session.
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
  /** `useRoute()` of the sign-in page. */
  route: { readonly query: Query }
  /** `navigateTo`. */
  navigate: (...target: SignInTarget) => unknown
  /** The form is busy with its own sign-in: it navigates away itself, a second navigation would interfere. */
  busy: MaybeRefOrGetter<boolean>
}

/**
 * For the sign-in page. Returns the navigation to where the person was heading: it is called after the
 * response to the page's own sign-in. `useSignInReturn` also calls that navigation itself when the person has
 * signed in in another tab: Better Auth re-reads the session, and the form is no longer needed. At the OAuth
 * step it navigates nowhere.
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
  /* `immediate`: the sign-in could also have happened while this page's chunk was loading. */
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
