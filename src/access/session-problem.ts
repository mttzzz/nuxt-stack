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

/** `session` — приложение не смогло прочитать сессию, `gateway` — до приложения запрос не дошёл. */
export type UnavailableKind = 'session' | 'gateway'

/* Наш отказ — конверт Nitro с числом статуса; у ответа шлюза (текст, HTML, пустое тело) его нет. */
const isOurEnvelope = (body: unknown): boolean =>
  typeof body === 'object' &&
  body !== null &&
  (('statusCode' in body && typeof body.statusCode === 'number') ||
    ('status' in body && typeof body.status === 'number'))

/** Чей 503 пришёл на запрос к нашему API; `body` — разобранный JSON ответа, а если это не JSON — что угодно. 503 приложения о другом —
 *  `undefined`: он касается только того, кто спрашивал. */
export function unavailableKind(status: number | undefined, body: unknown): UnavailableKind | undefined {
  if (status !== 503) return undefined
  if (sessionProblem(status, body) === 'unavailable') return 'session'
  return isOurEnvelope(body) ? undefined : 'gateway'
}
