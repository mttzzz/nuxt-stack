import type { Ref } from 'vue'

import type { SessionClient, SessionStore } from '../../../src/access/client/index.ts'

/* A real Better Auth session store in the test process, without a browser. The `useSession()` ref in it
   is live only when `window` exists, so the globals are set before the client is imported. */
Object.assign(globalThis, { window: globalThis, location: new URL('https://app.example.com/orders?page=2') })
const { createAuthClient } = await import('better-auth/vue')

export const signedIn = (user: object = {}) => ({
  session: { id: 's1', token: 't1' },
  user: { id: 'u1', permissions: ['viewUsers'], ...user },
})

export interface AuthServer {
  /** The `/get-session` response: a session, `null` for no session, a status for a refusal. */
  session: object | number | null
  /** How many times the session has been read. */
  reads: number
  /** Hold the next read: `reached` means the server has received it, `release` lets it answer. */
  hold: () => { reached: Promise<void>; release: () => void }
}

export interface Auth {
  server: AuthServer
  /** `useSession()` of the real client. */
  session: Readonly<Ref<SessionStore>>
  client: SessionClient
  signIn: () => Promise<unknown>
  signOut: () => Promise<unknown>
}

export function startAuth(session: AuthServer['session']): Auth {
  let held: { reach: () => void; released: Promise<void> } | undefined
  const server: AuthServer = {
    session,
    reads: 0,
    hold() {
      const reached = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      held = { reach: reached.resolve, released: released.promise }
      return { reached: reached.promise, release: released.resolve }
    },
  }
  async function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const { url, signal } = new Request(input, init)
    const { pathname } = new URL(url)
    if (pathname.endsWith('/sign-out')) {
      server.session = null
      return Response.json({ success: true })
    }
    if (pathname.endsWith('/sign-in/email')) {
      server.session = signedIn()
      return Response.json({ redirect: false, token: 't1', user: { id: 'u1' } })
    }
    server.reads += 1
    const answer = server.session
    const gate = held
    held = undefined
    if (gate !== undefined) {
      gate.reach()
      const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(signal.reason)
        })
      })
      await Promise.race([gate.released, aborted])
    }
    return typeof answer === 'number' ? new Response(null, { status: answer }) : Response.json(answer)
  }
  const client = createAuthClient({ baseURL: 'https://app.example.com', fetchOptions: { customFetchImpl: respond } })
  return {
    server,
    session: client.useSession(),
    client,
    signIn: () => client.signIn.email({ email: 'user@example.com', password: 'password' }),
    signOut: () => client.signOut(),
  }
}
