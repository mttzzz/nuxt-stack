import type { EventEmitter } from 'node:events'

import { Redis, type RedisOptions } from 'ioredis'

import { createLogger } from '../sentry/runtime/logger.ts'
import { withDeadline } from '../server/deadline.ts'
import { createRedisOutageTracker, type RedisOutageLog } from './outage.ts'

export { createRedisOutageTracker, type RedisOutageLog, type RedisOutageTracker } from './outage.ts'

/** What the package needs from an ioredis client. Not the Redis class: another library (unstorage)
 *  may have its own copy of ioredis, or a Cluster. */
export interface RedisConnection extends Pick<EventEmitter, 'on'> {
  readonly status: string
  quit: () => Promise<unknown>
  disconnect: () => void
}

/* All clients of the process: shutdown closes them together. */
const clients = new Set<RedisConnection>()

/** Attaches a disconnect log to a ready client and adds it to the shutdown registry. A client without
 *  an `error` listener prints every failure through console.error, and it reaches Sentry as an error.
 *  `role` is the logger name: it shows whose connection this is.
 *
 *  Returns the "connection is working again" mark. Usually the `ready` event sets it; a subscriber for which
 *  a live connection without a subscription is still an outage passes `recoverOnReady: false`
 *  and calls it itself after SUBSCRIBE. */
export function watchRedisClient(
  role: string,
  client: RedisConnection,
  { recoverOnReady = true }: { recoverOnReady?: boolean } = {},
): () => void {
  clients.add(client)
  const logger = createLogger(role)
  const outage = createRedisOutageTracker()
  const report = (entry: RedisOutageLog | null): void => {
    if (entry !== null) logger[entry.level](entry.message)
  }
  const recovered = (): void => {
    report(outage.recovered(Date.now()))
  }

  client.on('error', (error: Error) => {
    report(outage.error(error, Date.now()))
  })
  client.on('reconnecting', () => {
    report(outage.reconnecting(Date.now()))
  })
  if (recoverOnReady) client.on('ready', recovered)
  return recovered
}

/* The node died silently, without FIN: for ioredis the connection is alive, and commands would wait for a reply until the TCP timeout. The
   timeout runs only while a command is awaiting a reply, so it does not break an idle subscriber. */
const SOCKET_TIMEOUT_MS = 5_000
/* The new connection is silent too: ioredis holds back a command sent before the disconnect to retry it,
   and `maxRetriesPerRequest` does not count it, so without its own timeout it would never get a reply.
   The margin over the connection timeout covers one reconnect. */
const COMMAND_TIMEOUT_MS = 8_000

/** An ioredis client with a disconnect log, closed by shutdown. No reply for 5 seconds: the connection is dropped and brought up again;
 *  for commands that wait longer (`BLPOP`), set your own `socketTimeout` and `commandTimeout`. */
export function createRedisClient(role: string, options: RedisOptions): Redis {
  const client = new Redis({ socketTimeout: SOCKET_TIMEOUT_MS, commandTimeout: COMMAND_TIMEOUT_MS, ...options })
  watchRedisClient(role, client)
  return client
}

/** Shutdown step: `quit` to all, so Redis finishes reading the commands already started. If they miss
 *  the deadline (the server is unreachable and `quit` hangs in reconnection), disconnect:
 *  the process exits next. */
export async function closeRedisClients(timeoutMs: number): Promise<void> {
  const open = [...clients]
  clients.clear()
  await withDeadline(Promise.allSettled(open.map((client) => client.quit())), timeoutMs)
  for (const client of open) {
    if (client.status !== 'end') client.disconnect()
  }
}
