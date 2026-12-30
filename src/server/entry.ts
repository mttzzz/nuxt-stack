/* PRODUCTION BUILD ENTRY FOR BUN instead of the entry of Nitro's `bun` preset: the same `serve` from srvx
   on top of the Nitro app. An upstream change will not get here by itself: the fingerprint in `upstream.ts`
   watches for it. Differences from upstream:
     - the host is always 0.0.0.0: Nitro would read `HOST` from the environment, and `localhost` there would
       cut the pod probe off from the port;
     - the connection idle time comes from the config (the preset does not expose it, and Bun's default cuts
       a request after 10 seconds);
     - the request body limit is enforced by `body-limit.ts`, not by Bun: Bun rejects without saying anything;
     - the srvx signal handler is off: `shutdown.ts` owns the shutdown (the project's plugin, or without one
       the default shutdown), and two handlers would close the server before the drain. So Nitro's `close`
       hooks are not called in production;
     - requests in flight are counted: the shutdown waits for them without stopping the server;
     - sockets have limits and a single path (`websocket.ts`);
     - settings from `server/server.ts` are not read: they are in `stack.server`. */
import '#nitro/virtual/polyfills'
import { useNitroApp, useNitroHooks } from 'nitro/app'
import { serve } from 'srvx/bun'

import { bodyLimitsMb, idleTimeoutSeconds, sockets, startScheduleRunner } from '#nuxt-stack/server'

import { createBodyLimit } from './body-limit.ts'
import { captureProcessErrors } from './process-errors.ts'
import { countUnsentResponses, trackBackgroundWork, trackRequest } from './requests.ts'
import { installDefaultShutdown } from './shutdown.ts'

const nitroApp = useNitroApp()
const limitBody = createBodyLimit(bodyLimitsMb)

const server = serve({
  port: Number.parseInt(process.env.NITRO_PORT || process.env.PORT || '3000', 10),
  hostname: '0.0.0.0',
  silent: true,
  gracefulShutdown: false,
  bun: {
    idleTimeout: idleTimeoutSeconds,
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    ...(sockets === undefined ? {} : { websocket: sockets.handler }),
  },
  fetch(request) {
    if (sockets !== undefined && request.headers.get('upgrade') === 'websocket') return sockets.upgrade(request)
    const limited = limitBody(request)
    return limited instanceof Response ? limited : trackRequest(() => nitroApp.fetch(limited))
  },
})
countUnsentResponses(() => server.bun?.server?.pendingRequests ?? 0)
/* srvx accumulates `waitUntil` internally, and the only way to await it is `close()`, which also stops
   the listener and waits for all sockets to close. Without a listener it waits for this work alone. */
trackBackgroundWork(() => {
  if (server.bun !== undefined) delete server.bun.server
  return server.close()
})
installDefaultShutdown(useNitroHooks())

/* A mark in the readiness line: it shows that the build used this entry, not the preset's entry. */
process.stdout.write(
  `Listening on ${server.url} [nuxt-stack${sockets === undefined ? '' : `, websocket ${sockets.path}`}]\n`,
)

/* Nitro schedules (`scheduledTasks`) are started only by the entry: without this line they would silently never run. */
startScheduleRunner?.({ waitUntil: server.waitUntil })

captureProcessErrors((error, context) => nitroApp.captureError?.(error, context))
