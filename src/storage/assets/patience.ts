import { setTimeout as sleep } from 'node:timers/promises'

import { isNotConnected } from '../../net/index.ts'

const PATIENCE_MS = 5 * 60_000
const FIRST_PAUSE_MS = 1_000
const MAX_PAUSE_MS = 15_000

/**
 * Repeats the operation while there is no connection to the storage: a DNS failure on the runner lasts
 * for minutes, and a failed upload brings down the whole rollout. There is one deadline for all operations,
 * so that a hundred files don't each wait out their own. Waiting won't cure a refusal by the storage
 * itself, so it is passed on immediately.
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
