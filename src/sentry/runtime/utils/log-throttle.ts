/* Тексты бывают переменными: без потолка ключи копились бы в памяти. */
const MAX_KEYS = 100

/** Ограничитель одинаковых записей: `undefined` — промолчать, число — писать, столько таких же проглочено с прошлой записи. */
export function createLogThrottle(windowMs: number): (key: string) => number | undefined {
  const seen = new Map<string, { at: number; suppressed: number }>()
  return (key) => {
    const now = Date.now()
    const last = seen.get(key)
    if (last !== undefined && now - last.at < windowMs) {
      last.suppressed += 1
      return undefined
    }
    /* Вставка заново сдвигает ключ в конец: при переполнении уходит тот, что не писался дольше всех. */
    seen.delete(key)
    seen.set(key, { at: now, suppressed: 0 })
    if (seen.size > MAX_KEYS) {
      const [oldest = key] = seen.keys()
      seen.delete(oldest)
    }
    return last?.suppressed ?? 0
  }
}
