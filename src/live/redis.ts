/* ЖИВОЕ СОЕДИНЕНИЕ НА НЕСКОЛЬКИХ ПОДАХ: `send` и `close` доходят до всех. Pub/Sub ничего не хранит, поэтому после любого разрыва
   сокеты закрываются, проходят проверку заново, а экран перечитывает `onReconnect`. */

import type { RedisOptions } from 'ioredis'

import { createRedisClient } from '../redis/index.ts'
import { createLogger, createLogThrottle } from '../sentry/runtime/logger.ts'
import type { LiveSocket } from './server.ts'

/* Не 4401 и не 4403: клиент обязан вернуться. */
const RESYNC_CODE = 4000
/* Подписчик, чьё соединение умерло молча, без команды этого не замечает, а `PUBLISH` считает его получателем. */
const PING_MS = 30_000

export interface LiveBridge {
  send: (channel: string, text: string) => Promise<void>
  close: (channel: string, options: { code: number }) => Promise<void>
}

export interface LiveBridgeOptions {
  redis: RedisOptions
  /** Своё у каждого приложения: Pub/Sub общий на весь Redis. Номер базы пакет дописывает сам. */
  topic: string
}

/* Без `channel` — «мои кадры могли не дойти». */
interface Envelope {
  from: string
  channel?: string
  text?: string
  code?: number
}

const logger = createLogger('live')

/** Обёртка над `defineLiveSocket`: зовите её `send` и `close` вместо его. Свои сокеты получают сразу, чужие — через Redis. */
export function createLiveBridge(
  live: Pick<LiveSocket<unknown>, 'send' | 'close' | 'closeAll'>,
  { redis, topic }: LiveBridgeOptions,
): LiveBridge {
  const from = crypto.randomUUID()
  const name = `${topic}:${redis.db ?? 0}`
  const publisher = createRedisClient('live:publish', redis)
  /* Без срока команды проекта: опоздавший ответ на `SUBSCRIBE` отклонил бы обещание при живой подписке, и сокеты остались бы без
     перепроверки. Мёртвое соединение рвёт `socketTimeout`. */
  const subscriber = createRedisClient('live:subscribe', { ...redis, commandTimeout: undefined })
  const failures = createLogThrottle(60_000)
  let hasLost = false

  async function publish(message: Omit<Envelope, 'from'>): Promise<void> {
    try {
      await publisher.publish(name, JSON.stringify({ from, ...message }))
    } catch (error) {
      hasLost = true
      const suppressed = failures(name)
      /* Не `warn`: смена мастера Redis проходит за секунды, а потерянное лечит закрытие сокетов ниже. О долгом обрыве скажет сам клиент. */
      if (suppressed !== undefined) logger.info('кадр не ушёл соседним подам', error, { suppressed })
    }
  }

  /* Не дошедшее не повторить по порядку: пусть соседи закроют свои сокеты. */
  publisher.on('ready', () => {
    if (!hasLost) return
    hasLost = false
    void publish({})
  })
  /* Подписка на каждый `ready`, а не один раз: отклонённую во время сбоя ioredis не повторяет. */
  subscriber.on('ready', () => {
    subscriber.subscribe(name).then(
      () => live.closeAll(RESYNC_CODE),
      () => {},
    )
  })
  subscriber.on('message', (_name: string, message: string) => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- в этот канал пишет только мост */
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
