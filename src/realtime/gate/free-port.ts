/* Below the range the system gives to outgoing connections (32768 and up): a port of that range is taken by whoever connects next. */
const [FROM, TO] = [20_000, 32_000]

function isFree(port: number): boolean {
  try {
    Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } }).stop(true)
    return true
  } catch {
    return false
  }
}

export function freePort(): number {
  for (;;) {
    const port = FROM + Math.floor(Math.random() * (TO - FROM))
    if (isFree(port)) return port
  }
}

const ATTEMPTS = 5

/** `start` on ports that were free a moment ago. Another process may take one before the program listens on it: then once more on others. */
export async function onFreePorts<Started>(
  count: number,
  start: (...ports: number[]) => Promise<Started>,
  left = ATTEMPTS - 1,
): Promise<Started> {
  try {
    return await start(...Array.from({ length: count }, freePort))
  } catch (error) {
    if (left === 0 || !/EADDRINUSE|in use/iu.test(String(error))) throw error
    return onFreePorts(count, start, left - 1)
  }
}
