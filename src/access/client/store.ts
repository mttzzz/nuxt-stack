import { type Ref, watch } from 'vue'

import { abilitiesByName, type NamedAbilities } from '../by-name.ts'
import type { Abilities, Ability, SessionUser } from '../index.ts'
import { isUser } from '../user.ts'
import { fatalError } from './fatal-error.ts'

/* THE TAB'S SIGN-IN AND PERMISSIONS. The state is per module: there is one app per document, and the plugin
   subscribes to the session store once. A subscription for every wait would live forever: outside a component
   nobody will remove it. */

/** The Better Auth session store: what `useSession()` returns. */
export interface SessionStore {
  readonly data: unknown
  readonly error: unknown
  /** No data, still waiting for the response. */
  readonly isPending: boolean
  /** A read is in progress, and `data` holds the previous response. */
  readonly isRefetching: boolean
  readonly refetch: (options?: { query?: { disableCookieCache?: boolean } }) => Promise<unknown>
}

type SessionRef = Readonly<Ref<SessionStore>>

interface Access {
  session: SessionRef
  abilities: NamedAbilities
  account?: (() => string | undefined) | undefined
}

let access: Access | undefined

/** Tells `can`, `<Can>`, the page gate and `waitForSession` who is signed in and which abilities the project
 *  has. Called once, in a `*.client.ts` plugin: on the server the module state would be shared by all visitors. */
export function provideAccess({
  session,
  abilities,
  account,
}: {
  session: SessionRef
  abilities: Abilities
  /**
   * For a project where one person works in several accounts and switches between them without signing in: the id of the present one, read
   * reactively; `undefined`: not known yet. What he typed in one does not come back in another after a reload of the page.
   */
  account?: () => string | undefined
}): void {
  if (import.meta.server) {
    throw new Error('[nuxt-stack] provideAccess — только для браузера: назовите плагин *.client.ts')
  }
  access = { session, abilities: abilitiesByName(abilities), account }
}

/** The same, or nothing in a project without access rights. */
export const providedAccess = (): Access | undefined => access

export function currentAccess(): Access {
  if (access === undefined) {
    throw fatalError(500, '[nuxt-stack] права не подключены: нужен provideAccess({ session, abilities }) в плагине')
  }
  return access
}

/** An ability by name; an unknown name is an error, not "allowed". */
export function abilityNamed(name: string): Ability<unknown[]> {
  const found = currentAccess().abilities.get(name)
  if (found === undefined) throw fatalError(500, `[nuxt-stack] способности «${name}» в списке проекта нет`)
  return found.ability
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

/** An «enter as» visit: the server refuses changes of the person's own things, so none are offered. */
export const isVisiting = (): boolean =>
  typeof field(field(access?.session.value.data, 'session'), 'impersonatedBy') === 'string'

export function userOf({ data }: SessionStore): SessionUser | null {
  const user = field(data, 'user')
  return isUser(user) ? user : null
}

/** Who is signed in; nobody in a project without access rights. */
export const signedInUser = (): SessionUser | null => (access === undefined ? null : userOf(access.session.value))

export const isSignedIn = (store: SessionStore): boolean =>
  Boolean(field(store.data, 'session')) && userOf(store) !== null

/** The read failed: the server or the network did not respond. 401 is a response: there is no session.
 *  On a failure the previous data stays. */
export const isReadFailure = ({ error }: SessionStore): boolean =>
  error !== null && error !== undefined && field(error, 'status') !== 401

const isAnswered = (store: SessionStore, fresh: boolean): boolean => !store.isPending && !(fresh && store.isRefetching)

/**
 * Waits for the response about the session. `{ data: null, error: null, isPending: true }` means there is no
 * response yet: the store also looks like this after a `refetch()` whose read was superseded by another one
 * (return to the tab, network, another tab). `fresh`: the previous data will not do, the response of the
 * read in progress is needed.
 */
export function whenAnswered(session: SessionRef, { fresh }: { fresh: boolean }): Promise<SessionStore> {
  if (isAnswered(session.value, fresh)) return Promise.resolve(session.value)
  return new Promise((resolve) => {
    watch(
      () => isAnswered(session.value, fresh),
      () => {
        /* The response itself, not what the store holds by the time `await` resumes: a new read could have started. */
        resolve(session.value)
      },
      { once: true, flush: 'sync' },
    )
  })
}

/** Asks the server who this is, past the cache in the cookie. */
export async function readSessionAgain(): Promise<'alive' | 'ended' | 'unknown'> {
  if (access === undefined) return 'unknown'
  const { session } = access
  await session.value.refetch({ query: { disableCookieCache: true } })
  const store = await whenAnswered(session, { fresh: true })
  if (isReadFailure(store)) return 'unknown'
  return isSignedIn(store) ? 'alive' : 'ended'
}
