import { defineHandler, type EventHandler } from 'nitro/h3'

import { EXPIRED, withDeadline } from './deadline.ts'
import { isShuttingDown } from './shutdown.ts'

/* ГОТОВНОСТЬ ПОДА — РАЗОВЫЙ БАРЬЕР СТАРТА, а не проверка «жива ли зависимость сейчас». База и пулер общие: проба, которая спрашивает их
   каждый раз, при их моргании выкинула бы из ротации все поды сразу, и вместо понятной ошибки приложения клиент получил бы 503
   шлюза. Новый же под без доступа к базе барьер не пройдёт, и выкатка остановится на нём. */

/** Барьер зависимости: обещание (`select 1`) — пройден, когда выполнится; `false` — ещё нет; `'off'` — в этом режиме не проверяется. */
export type StartupBarrier = () => Promise<unknown> | boolean | 'off'

type BarrierState = 'passed' | 'pending' | 'off'

/* Меньше таймаута пробы: висящая база даёт понятный ответ, а не обрыв. */
const PING_TIMEOUT_MS = 1_000

function once(barrier: StartupBarrier): () => Promise<BarrierState> {
  let passed = false
  return async () => {
    if (passed) return 'passed'
    try {
      const answer = await withDeadline(Promise.resolve(barrier()), PING_TIMEOUT_MS)
      if (answer === 'off') return 'off'
      /* Только в одну сторону: медленный ответ прошлой пробы не должен снять барьер, который следующая уже прошла. */
      if (answer !== false && answer !== EXPIRED) passed = true
    } catch {
      /* Не ответила: следующая проба спросит снова. Причину в ответ не кладём — проба открытая, а в тексте драйвера бывает адрес. */
    }
    return passed ? 'passed' : 'pending'
  }
}

/** Ручка готовности: `{status:'ready'}` — когда пройдены все барьеры; 503 `starting` до того и 503 `shutting_down` с SIGTERM.
 *  Пройденный барьер больше не спрашивают. */
export function defineReadiness(barriers: Record<string, StartupBarrier>): EventHandler {
  const checks = Object.entries(barriers).map(([name, barrier]) => [name, once(barrier)] as const)
  return defineHandler(async (event) => {
    if (isShuttingDown()) {
      event.res.status = 503
      return { status: 'shutting_down' }
    }
    const states = await Promise.all(checks.map(async ([name, check]) => [name, await check()] as const))
    const ready = states.every(([, state]) => state !== 'pending')
    if (!ready) event.res.status = 503
    return { status: ready ? 'ready' : 'starting', startup: Object.fromEntries(states) }
  })
}
