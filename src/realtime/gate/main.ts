/* The program of the gate: `bun build` makes one file of it, the image holds nothing else. Settings come from the environment
   (`settings.ts`), there is no other way to give them. */

import { createGate } from './gate.ts'
import { readSettings } from './settings.ts'

/* While the address is still in the lists of the cluster, calls come: they are answered, and their connections closed. */
const LEAVING_MS = 3_000

const settings = readSettings(process.env)
const gate = createGate(settings)
let isLeaving = false

const server = Bun.serve({
  port: settings.port,
  /* The longest there is: a portal keeps its connections, and one closed under a call would lose it. */
  idleTimeout: 255,
  /* Above the limit of the gate itself: Bun refuses without a word. */
  maxRequestBodySize: 8 * 1024 * 1024,
  routes: {
    '/health/live': new Response('ok'),
    '/health/ready': async () =>
      !isLeaving && (await gate.isReady()) ? new Response('ok') : new Response('not ready', { status: 503 }),
    '/metrics': async () =>
      new Response(await gate.metrics(), { headers: { 'content-type': 'text/plain; version=0.0.4' } }),
  },
  async fetch(request) {
    const response = await gate.answer(request)
    if (isLeaving) response.headers.set('connection', 'close')
    return response
  },
})
console.info(`[gate] порт ${String(server.port)}, порталы: ${[...settings.keys.keys()].join(', ')}`)

async function leave(): Promise<void> {
  if (isLeaving) return
  isLeaving = true
  await Bun.sleep(LEAVING_MS)
  await server.stop()
  process.exit(0)
}
process.on('SIGTERM', () => void leave())
process.on('SIGINT', () => void leave())
