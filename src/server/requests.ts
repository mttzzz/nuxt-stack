import { setTimeout as delay } from 'node:timers/promises'

/* HTTP-ЗАПРОСЫ В РАБОТЕ: выключение ждёт их, прежде чем закрыть пулы.

   Счётчиков два, потому что порознь каждый врёт. Bun забывает запрос, как только клиент оборвал соединение, а обработчик в это
   время ещё пишет в базу. Обработчик же завершается раньше, чем уходит тело ответа, — его до последнего байта держит счётчик Bun.
   Открытый сокет не считает ни один. Наполняет счётчики `entry.ts`; в dev и в тестах его нет, и ждать нечего. */

const POLL_INTERVAL_MS = 50

let handling = 0
let unsentResponses = (): number => 0

/** Исполняет обработчик; запрос в работе, пока обработчик не завершится — ответом или ошибкой. */
export async function trackRequest(handle: () => Response | Promise<Response>): Promise<Response> {
  handling += 1
  try {
    return await handle()
  } finally {
    handling -= 1
  }
}

/** Подключает счётчик запросов, чей ответ сервер ещё не отправил целиком. */
export function countUnsentResponses(count: () => number): void {
  unsentResponses = count
}

/** Ждёт, пока запросов в работе не останется, но не дольше `timeoutMs`. Возвращает, сколько их осталось. */
export async function waitForIdleRequests(timeoutMs: number): Promise<number> {
  const deadline = performance.now() + timeoutMs
  const poll = async (): Promise<number> => {
    const active = Math.max(handling, unsentResponses())
    if (active === 0 || performance.now() >= deadline) return active
    await delay(POLL_INTERVAL_MS)
    return poll()
  }
  return poll()
}
