/* A LIVE CONNECTION ACROSS SEVERAL PODS: `send` and `close` reach all of them. Pub/Sub stores nothing, so after
   any disconnect the sockets are closed, go through the check again, and the screen is re-read by `onReconnect`. */

import type { RedisOptions } from 'ioredis'

import { createRedisClient } from '../redis/index.ts'
import { createLogger, createLogThrottle } from '../sentry/runtime/logger.ts'
import type { LiveSocket } from './server.ts'

/* Neither 4401 nor 4403: the client must come back. */
const RESYNC_CODE = 4000
/* A subscriber whose connection died silently does not notice it without a command, while `PUBLISH`
   counts it as a recipient. */
const PING_MS = 30_000

export interface LiveBridge {
  send: (channel: string, text: string) => Promise<void>
  close: (channel: string, options: { code: number }) => Promise<void>
}

export interface LiveBridgeOptions {
  redis: RedisOptions
  /** Each application has its own: Pub/Sub is shared across the whole Redis. The package appends the database number itself. */
  topic: string
}

/* Without `channel` it means "my frames may not have arrived". */
interface Envelope {
  from: string
  channel?: string
  text?: string
  code?: number
}

const logger = createLogger('live')

/** A wrapper over `defineLiveSocket`: call the wrapper's `send` and `close` instead of those of `defineLiveSocket`.
 * Own sockets get it immediately, others via Redis. */
export function createLiveBridge(
  live: Pick<LiveSocket<unknown>, 'send' | 'close' | 'closeAll'>,
  { redis, topic }: LiveBridgeOptions,
): LiveBridge {
  const from = crypto.randomUUID()
  const name = `${topic}:${redis.db ?? 0}`
  const publisher = createRedisClient('live:publish', redis)
  /* Without the project's command timeout: a late reply to `SUBSCRIBE` would reject the promise while the
     subscription is alive, and the sockets would be left without a re-check. A dead connection is dropped by
     `socketTimeout`. */
  const subscriber = createRedisClient('live:subscribe', { ...redis, commandTimeout: undefined })
  const failures = createLogThrottle(60_000)
  let hasLost = false

  async function publish(message: Omit<Envelope, 'from'>): Promise<void> {
    try {
      await publisher.publish(name, JSON.stringify({ from, ...message }))
    } catch (error) {
      hasLost = true
      const suppressed = failures(name)
      /* Not `warn`: a Redis master switchover takes seconds, and closing the sockets below heals what was lost. The
         client itself will report a long outage. */
      if (suppressed !== undefined) logger.info('кадр не ушёл соседним подам', error, { suppressed })
    }
  }

  /* What did not get through cannot be replayed in order: let the neighbors close their sockets. */
  publisher.on('ready', () => {
    if (!hasLost) return
    hasLost = false
    void publish({})
  })
  /* Subscribe on every `ready`, not once: ioredis does not retry a subscription rejected during a failure. */
  subscriber.on('ready', () => {
    subscriber.subscribe(name).then(
      () => live.closeAll(RESYNC_CODE),
      () => {},
    )
  })
  subscriber.on('message', (_name: string, message: string) => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the bridge writes to this channel */
    const { from: sender, channel, text, code } = JSON.parse(message) as Envelope
    if (sender === from) return
    if (channel === undefined) live.closeAll(RESYNC_CODE)
    else if (code === undefined) live.send(channel, text!)
    else live.close(channel, { code })
  })
  setInterval(() => {
    subscriber.ping().catch(() => {})
  }, PING_MS).unref()

  return {
    send(channel, text) {
      live.send(channel, text)
      return publish({ channel, text })
    },
    close(channel, { code }) {
      live.close(channel, { code })
      return publish({ channel, code })
    },
  }
}
