/* СОЕДИНЕНИЕ ЗАКРЫЛОСЬ, ОТВЕТА НЕ БЫЛО. Сервер закрывает keep-alive соединение, а пул Bun в тот же миг отдаёт его запросу. GET,
   HEAD, PUT и DELETE в этой гонке Bun переотправляет сам, POST и PATCH — нет (oven-sh/bun#45138). Починит апстрим — снимать этот
   модуль и его вызовы.

   Дошёл ли запрос до сервера, повтор не различает: обрыв без ответа значит и «не принят», и «принят, а ответ потерян». За
   безопасность второго запроса отвечает вызывающий: эффект идемпотентен либо цена повтора приемлема. */

/* `ECONNRESET` — fetch Bun, на FIN и на RST; `ERR_REDIS_CONNECTION_CLOSED` — RedisClient Bun. */
const CONNECTION_CLOSED_CODES: Readonly<Record<string, true>> = {
  ECONNRESET: true,
  ERR_REDIS_CONNECTION_CLOSED: true,
}

const NOT_CONNECTED_CODES: Readonly<Record<string, true>> = {
  ECONNREFUSED: true,
  ENOTFOUND: true,
  EAI_AGAIN: true,
  EHOSTUNREACH: true,
  ENETUNREACH: true,
}

/* Цепочки короче трёх (ofetch кладёт ошибку fetch в `cause`), а потолок не даёт зациклиться на циклической причине. */
const CAUSE_DEPTH = 4

/* `'code' in error`, а не собственное поле: RedisError Bun держит `code` на прототипе. Текст признаком не служит. */
function hasCode(error: unknown, codes: Readonly<Record<string, true>>): boolean {
  let current = error
  for (let depth = 0; depth < CAUSE_DEPTH && typeof current === 'object' && current !== null; depth += 1) {
    const code = 'code' in current ? current.code : undefined
    if (typeof code === 'string' && Object.hasOwn(codes, code)) return true
    current = 'cause' in current ? current.cause : undefined
  }
  return false
}

/** Соединение закрыто под запросом, ответа не было: исход запроса неизвестен. */
export const isConnectionClosed = (error: unknown): boolean => hasCode(error, CONNECTION_CLOSED_CODES)

/** Соединение не открылось: запрос до сервера точно не дошёл. */
export const isNotConnected = (error: unknown): boolean => hasCode(error, NOT_CONNECTED_CODES)

export interface FreshAttempt {
  /** Повтор: соединение открывают мимо пула (`keepalive: false` у fetch и ofetch). */
  readonly fresh: boolean
  /** Сколько срока осталось попытке, мс; без `budgetMs` — `Infinity`. */
  readonly leftMs: number
}

export interface RetryOnFreshConnectionOptions<T> {
  /** Срок обеих попыток вместе, мс: повтор получает остаток, поэтому худший случай вызова не растёт. */
  budgetMs?: number
  /** Повторять ли после отказа; по умолчанию — `isConnectionClosed`. */
  retryError?: (error: unknown) => boolean
  /** Повторять ли после значения (ответ с ошибкой, который не исключение); по умолчанию — никогда. */
  retryValue?: (value: T) => boolean
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Одна попытка и не больше одного повтора — на свежем соединении и в остатке срока. */
export async function retryOnFreshConnection<T>(
  attempt: (attempt: FreshAttempt) => Promise<T>,
  options: RetryOnFreshConnectionOptions<T> = {},
): Promise<T> {
  const { budgetMs = Number.POSITIVE_INFINITY, retryError = isConnectionClosed, retryValue } = options
  const startedAt = performance.now()
  let first: Outcome<T>
  try {
    first = { ok: true, value: await attempt({ fresh: false, leftMs: budgetMs }) }
  } catch (error) {
    first = { ok: false, error }
  }
  const leftMs = Math.floor(budgetMs - (performance.now() - startedAt))
  const worthRetrying = first.ok ? retryValue?.(first.value) === true : retryError(first.error)
  if (worthRetrying && leftMs >= 1) return attempt({ fresh: true, leftMs })
  if (first.ok) return first.value
  throw first.error
}
