import { getClient, isEnabled } from '@sentry/bun'
import { dsnToString } from '@sentry/core'
import { defineHandler, getRequestIP, type RequestEvent, setResponseStatus, useRuntimeConfig } from 'nuxt/server'

import { isReaderRegistered, requestSession } from '../../../access/server/session.ts'
import { addressed } from '../utils/envelope.ts'
import { pauseOf } from '../utils/pause.ts'
import { requestUser } from '../utils/request-user.ts'

/* The address is open to everyone, and the body is loaded into memory whole: Bun's ceiling is 128 MB, and a few
   such requests would bring down the pod. Sentry accepts an event of up to 1 MiB. */
const MAX_ENVELOPE_BYTES = 4 * 1024 * 1024
/* A store that is silent would otherwise hold the envelopes in memory, and the connections of the tabs. */
const STORE_TIMEOUT_MS = 5_000

/* The tunnel has no `/access` wrapper, so it reads the session itself. In a project without `/access` a project
   hook puts the user into the context. */
async function senderOf(event: RequestEvent): Promise<unknown> {
  if (!isReaderRegistered()) return event.context.user
  const state = await requestSession(event)
  return state.status === 'user' ? state.user : undefined
}

/* Tunnel for browser events: blockers cut off direct requests to Sentry. The address is that of the server SDK,
   never the one an envelope names, so nothing can be forwarded through it to someone else's address. The server
   fills in the user and IP: Sentry sees the pod's address, and the browser does not report the user. It also names
   the source maps of our files: the files themselves carry no mark. */
export default defineHandler(async (event) => {
  const dsn = getClient()?.getDsn()
  /* The test stand is the same kind of production build, and the browser there sends events too. */
  if (!isEnabled() || dsn === undefined) {
    setResponseStatus(event, 204)
    return null
  }
  /* The declared length decides, before the body is read. No length is also a refusal: `sendBeacon` and `fetch`
     with a string always declare it. */
  const length = Number(event.req.headers.get('content-length') ?? Number.NaN)
  if (!(length <= MAX_ENVELOPE_BYTES)) {
    setResponseStatus(event, 413)
    return { error: 'Envelope too large' }
  }
  const envelope = Buffer.from(await event.req.arrayBuffer())
  if (envelope.length === 0) {
    setResponseStatus(event, 400)
    return { error: 'Empty request body' }
  }

  const ip = getRequestIP(event, { xForwardedFor: true })
  const user = { ...requestUser(await senderOf(event)), ...(ip && { ip_address: ip }) }
  const { protocol, host, port, path, projectId, publicKey = '' } = dsn
  const origin = `${protocol}://${host}${port ? `:${port}` : ''}${path ? `/${path}` : ''}`
  try {
    const { status, headers } = await fetch(`${origin}/api/${projectId}/envelope/`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        /* Not every store reads the key from the envelope itself. */
        'x-sentry-auth': `Sentry sentry_version=7, sentry_client=nuxt-stack.tunnel, sentry_key=${publicKey}`,
      },
      body: addressed(envelope, {
        user,
        dsn: dsnToString(dsn),
        key: publicKey,
        assets: useRuntimeConfig().app.buildAssetsDir,
      }),
      signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
    })
    const pause = pauseOf(status, headers)
    if (pause !== undefined) event.res.headers.set('retry-after', String(pause))
    return { status }
  } catch {
    /* The store being unavailable is not the user's concern: the tab reads only for how long to be silent. */
    return { status: 502 }
  }
})
