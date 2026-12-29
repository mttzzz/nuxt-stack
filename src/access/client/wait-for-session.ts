import { loadState } from '../../deploy-guard/runtime/load-state.ts'
import { say } from '../../words/access/index.ts'
import { fatalError } from './fatal-error.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/* The database comes back in seconds or minutes: pooler restart, primary switchover. */
const RETRY_MS = 5_000
const WINDOW_MS = 120_000
/* A connection can also die silently: we ask again. Each next timeout is twice as long, so a slow
   server will manage to respond. */
const SILENT_MS = 30_000

/* After sign-in and sign-out Better Auth re-reads the session not immediately but on a 10 ms timer: until
   then the store answers the old way and gives no sign of it. A timer set later and for a longer delay will
   fire after it. */
const SIGNAL_LAG_MS = 20

const unavailable = (): Error => fatalError(503, say.unavailable)

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

async function readAnswer(required: boolean, deadline: number, silentMs = SILENT_MS): Promise<boolean> {
  const { session } = currentAccess()
  /* On a page open without sign-in the answer "signed in" redirects away from it, so old data is not trusted
   * there: after sign-out the store still holds the old user. */
  const store = await Promise.race([whenAnswered(session, { fresh: !required }), delay(silentMs)])
  if (store === undefined) {
    /* Nobody is waiting for the answer any more: `answerInTime`. */
    if (Date.now() >= deadline) return false
    /* A new read cancels the one that went silent. */
    void session.value.refetch()
    return readAnswer(required, deadline, silentMs * 2)
  }
  /* The re-read failed, but the session is known: the tab keeps working. */
  if (!isReadFailure(store) || (required && isSignedIn(store))) return isSignedIn(store)
  if (!required) return false
  if (Date.now() >= deadline) throw unavailable()
  await delay(RETRY_MS)
  /* During the pause the store could have re-read the session on its own: a new read would cancel the one in flight. */
  if (isReadFailure(session.value)) await session.value.refetch()
  return readAnswer(required, deadline)
}

async function confirmedAnswer(required: boolean): Promise<boolean> {
  const deadline = Date.now() + WINDOW_MS
  const signedIn = await readAnswer(required, deadline)
  if (signedIn === required) return signedIn
  /* This answer will take the person off the page: check that it has not lagged behind a sign-in or sign-out. */
  await delay(SIGNAL_LAG_MS)
  return readAnswer(required, deadline)
}

/** `undefined`: no answer for two minutes. */
function answerInTime(required: boolean): Promise<boolean | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, WINDOW_MS)
    void confirmedAnswer(required)
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer)
      })
  })
}

/**
 * Whether the person is signed in, for the project's global middleware. `required`: the page will not open
 * without sign-in; then a read failure is not "not signed in", and the session is re-read every five
 * seconds. Two minutes without an answer give a 503 screen, while a page open to everyone simply opens.
 * On the server it is `false` immediately: the browser knows the session.
 */
export async function waitForSession({ required }: { required: boolean }): Promise<boolean> {
  if (import.meta.server) return false
  /* The load watchdog (deploy-guard) will not mistake the waiting for an app that failed to start. */
  const load = loadState()
  if (load !== undefined) load.waiting += 1
  try {
    const answer = await answerInTime(required)
    if (answer === undefined && required) throw unavailable()
    return answer ?? false
  } finally {
    if (load !== undefined) load.waiting -= 1
  }
}
