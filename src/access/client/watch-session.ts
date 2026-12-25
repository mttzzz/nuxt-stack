import { watch } from 'vue'

import { isSaid, rememberSaid } from '../../errors/said.ts'
import { isRead } from '../../request-kind.ts'
import { sessionProblem, type UnavailableKind, unavailableKind } from '../session-problem.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/* How long we wait for the action's own words: the response is still being read and parsed,
 * and a person will not notice such a pause. */
const OWN_WORDS_MS = 300

export interface SessionHandlers {
  /**
   * The service is temporarily unavailable, the person's action failed, and the page kept quiet
   * about it: if it named the failure with the words of `createFailureText`, this does not arrive.
   * The session is most likely alive: the tab is not redirected, the action can be retried.
   * It does not arrive for reads: the screen itself reports those,
   * and tabs read even with no person there.
   */
  unavailable: (kind: UnavailableKind) => void
  /**
   * The person was signed in, and the session is gone, for any reason: revoked, expired,
   * the user was deleted, signed out in a neighboring tab. Sign-out in this tab is the same kind
   * of loss: only the project can tell it apart, with its own flag. Does not arrive for a guest;
   * if they sign in again and lose the session again, it arrives once more.
   */
  ended: () => void
}

/* The address of whoever answered: after a redirect it may be the storage, not us. A hand-built response has none. `/api/auth/**` are
   the endpoints of Better Auth itself, their failures are handled by its client. */
function isOurApi(input: RequestInfo | URL, response: Response): boolean {
  const { href, origin } = globalThis.location
  const requested = input instanceof Request ? input.url : input
  const url = new URL(response.url || requested, href)
  return url.origin === origin && /^\/api\/(?!auth(?:\/|$))/u.test(url.pathname)
}

/* A copy: the calling code reads the original. */
const jsonOf = (response: Response): Promise<unknown> =>
  response
    .clone()
    .json()
    .catch(() => undefined)

/**
 * Watches the session store and the responses of our API; what it learns from a response
 * it reports before the calling code receives it. Wraps `globalThis.fetch`, not `$fetch`:
 * the `$fetch` auto-import is captured before plugins, while everyone reads `fetch`
 * at request time. XMLHttpRequest bypasses it: use `sessionProblem` and `unavailableKind` for that.
 */
export function watchSession({ unavailable, ended }: SessionHandlers): void {
  const { session } = currentAccess()
  const { fetch: original } = globalThis
  let wasSignedIn = isSignedIn(session.value)
  let checking: Promise<void> | undefined

  /* Waiting and a read failure are not answers: nobody is considered signed out because of them. `sync` makes the handler run before
     the code whose failure forced the session re-read gets its response. */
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

  /* The refusal itself decides nothing: it could be late, with the session already different.
   * A new read decides, and the watcher above will see the loss. */
  async function check(response: Response): Promise<void> {
    await session.value.refetch()
    if (isReadFailure(await whenAnswered(session, { fresh: true }))) sayUnlessSaid(response, 'session')
  }

  /* The action reports its refusal itself, and more precisely: "unknown whether it went through". We wait for
     those words and speak only if they are absent. Writes sent together are one action: if the refusal of one
     is reported, we keep quiet about the rest. */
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
      /* Refusals arrive in a batch, and each new read would cancel the previous one. A guest has nothing to
         re-read: for them a 401 is not news. */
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
