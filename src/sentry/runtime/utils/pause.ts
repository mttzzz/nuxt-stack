const DEFAULT_PAUSE_S = 60

/** For how many seconds the store asks to send no errors; `undefined`: it does not ask. */
export function pauseOf(status: number, headers: Headers): number | undefined {
  const limits = headers.get('x-sentry-rate-limits')
  if (limits !== null) {
    /* `60:error;transaction:organization, 2700::key`: seconds, what they are about (nothing: everything), whose limit it is. */
    const pauses = limits.split(',').flatMap((limit) => {
      const [seconds = '', categories] = limit.trim().split(':')
      return !categories || categories.split(';').includes('error')
        ? [Number.parseInt(seconds, 10) || DEFAULT_PAUSE_S]
        : []
    })
    return pauses.length > 0 ? Math.max(...pauses) : undefined
  }
  const after = headers.get('retry-after')
  if (after === null) return status === 429 ? DEFAULT_PAUSE_S : undefined
  const seconds = /^\d+$/u.test(after) ? Number(after) : Math.ceil((Date.parse(after) - Date.now()) / 1000)
  return seconds > 0 ? seconds : undefined
}
