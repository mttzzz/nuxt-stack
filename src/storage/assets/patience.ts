import { setTimeout as sleep } from 'node:timers/promises'

import { isNotConnected } from '../../net/index.ts'

const PATIENCE_MS = 5 * 60_000
const FIRST_PAUSE_MS = 1_000
const MAX_PAUSE_MS = 15_000

/**
 * Повторяет операцию, пока до хранилища нет соединения: сбой DNS у раннера длится минуты, а упавшая заливка роняет всю выкатку. Срок один на
 * все операции, чтобы сотня файлов не ждала каждый своё. Отказ самого хранилища ожидание не вылечит, он уходит сразу.
 */
export function createPatience(patienceMs = PATIENCE_MS): <T>(operation: () => Promise<T>) => Promise<T> {
  const deadline = performance.now() + patienceMs
  let isAnnounced = false

  async function attempt<T>(operation: () => Promise<T>, pauseMs: number): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (!isNotConnected(error) || performance.now() + pauseMs > deadline) throw error
      if (!isAnnounced) {
        isAnnounced = true
        process.stdout.write(
          `[publish-assets] нет связи с хранилищем, жду до ${String(patienceMs / 1_000)} с: ${String(error)}\n`,
        )
      }
      await sleep(pauseMs)
      return attempt(operation, Math.min(pauseMs * 2, MAX_PAUSE_MS))
    }
  }
  return (operation) => attempt(operation, FIRST_PAUSE_MS)
}
