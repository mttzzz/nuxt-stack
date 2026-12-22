/* Отказы, по которым вкладка решает, жива ли сессия. Опознаёт их код, а не статус: 503 бывает и настоящим сбоем, 401 — чужим. */
export const UNAUTHORIZED = 'UNAUTHORIZED'
export const SESSION_UNAVAILABLE = 'SESSION_UNAVAILABLE'

/* Без слов о сессии и базе: человеку нужно знать одно — повторить позже. */
export const SESSION_UNAVAILABLE_MESSAGE = 'Сервис временно недоступен, попробуйте ещё раз через минуту'
export const SESSION_UNAVAILABLE_RETRY_AFTER = '5'

function codeOf(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || !('data' in body)) return undefined
  const { data } = body
  return typeof data === 'object' && data !== null && 'code' in data ? data.code : undefined
}

/** Что значит отказ нашего API; `body` — разобранный JSON ответа. `ended` — сессии нет, `unavailable` — её не удалось прочитать,
 *  и человек, возможно, вошёл. Остальные отказы — не о сессии. */
export function sessionProblem(status: number | undefined, body: unknown): 'ended' | 'unavailable' | undefined {
  const code = codeOf(body)
  if (status === 401 && code === UNAUTHORIZED) return 'ended'
  return status === 503 && code === SESSION_UNAVAILABLE ? 'unavailable' : undefined
}
