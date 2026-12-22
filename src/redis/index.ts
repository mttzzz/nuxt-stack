import type { EventEmitter } from 'node:events'

import { Redis, type RedisOptions } from 'ioredis'

import { createLogger } from '../sentry/runtime/logger.ts'
import { withDeadline } from '../server/deadline.ts'
import { createRedisOutageTracker, type RedisOutageLog } from './outage.ts'

export { createRedisOutageTracker, type RedisOutageLog, type RedisOutageTracker } from './outage.ts'

/** Что пакету нужно от клиента ioredis. Не класс Redis: у чужой библиотеки (unstorage) бывает своя копия ioredis или Cluster. */
export interface RedisConnection extends Pick<EventEmitter, 'on'> {
  readonly status: string
  quit: () => Promise<unknown>
  disconnect: () => void
}

/* Все клиенты процесса: выключение закрывает их разом. */
const clients = new Set<RedisConnection>()

/** Вешает на готового клиента журнал обрывов и ставит его в реестр выключения. Клиент без слушателя `error` печатает каждый сбой
 *  через console.error, и он уходит в Sentry ошибкой. `role` — имя логгера: по нему видно, чей это коннект.
 *
 *  Возвращает отметку «соединение снова рабочее». Обычно её ставит событие `ready`; подписчик, для которого живой коннект без
 *  подписки — ещё обрыв, передаёт `recoverOnReady: false` и зовёт её сам после SUBSCRIBE. */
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

/** Клиент ioredis с журналом обрывов, которого закроет выключение. */
export function createRedisClient(role: string, options: RedisOptions): Redis {
  const client = new Redis(options)
  watchRedisClient(role, client)
  return client
}

/** Шаг выключения: `quit` всем — Redis дочитывает начатые команды. Не уложились в срок (сервер недоступен, и `quit` висит в
 *  переподключении) — обрыв: процесс выходит следом. */
export async function closeRedisClients(timeoutMs: number): Promise<void> {
  const open = [...clients]
  clients.clear()
  await withDeadline(Promise.allSettled(open.map((client) => client.quit())), timeoutMs)
  for (const client of open) {
    if (client.status !== 'end') client.disconnect()
  }
}
