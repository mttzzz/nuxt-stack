/* ОБРЫВ СОЕДИНЕНИЯ, КОТОРЫЙ ПРОХОДИТ САМ: остановка и запуск Postgres, смена мастера, выкатка PgBouncer. По этому признаку
   вызывающий решает, шуметь ли сразу. Зависимостей нет: модуль берут и шина задач на Bun.SQL, и код на postgres.js. */

/* Драйверы кладут причину то в код, то только в текст. `server login has been failing` PgBouncer отвечает из кеша неудачного
   входа, пока Postgres переключается. */
const TRANSIENT_FRAGMENTS: readonly string[] = [
  'server shutting down',
  'connection closed',
  'failed to connect',
  'connection refused',
  'connection terminated',
  'connection reset',
  'terminating connection due to administrator command',
  'the database system is shutting down',
  'the database system is starting up',
  'the database system is in recovery mode',
  'server closed the connection unexpectedly',
  'server conn crashed',
  'server login has been failing',
  'econnrefused',
  'econnreset',
  'epipe',
]

/* SQLSTATE лежит в `code` у postgres.js и в `errno` у Bun.SQL: там `code` занят ярлыком транспорта. */
const TRANSIENT_CODES: Readonly<Record<string, true>> = {
  ERR_POSTGRES_CONNECTION_CLOSED: true,
  ERR_POSTGRES_CONNECTION_REFUSED: true,
  ERR_POSTGRES_CONNECTION_TIMEOUT: true,
  CONNECTION_CLOSED: true,
  CONNECTION_ENDED: true,
  CONNECTION_DESTROYED: true,
  CONNECT_TIMEOUT: true,
  EAI_AGAIN: true,
  ECONNREFUSED: true,
  ECONNRESET: true,
  EHOSTUNREACH: true,
  ENETUNREACH: true,
  ENOTFOUND: true,
  EPIPE: true,
  ETIMEDOUT: true,
  '57P01': true,
  '57P02': true,
  '57P03': true,
}
const CONNECTION_EXCEPTION = /^08[0-9A-Z]{3}$/u
const SQLSTATE = /^[0-9A-Z]{5}$/u

/* Отказ учётных данных и перегрузка сами не пройдут, хотя PgBouncer шлёт их тем же 08P01, что и обрыв: такой текст у любого
   звена цепочки перевешивает и код, и транзиентный текст рядом. */
const PERMANENT_FRAGMENTS: readonly string[] = [
  'password authentication failed',
  'too many clients',
  'no more connections allowed',
]

/* Сама ошибка и три вложенные причины: обёртки короткие, а потолок не даёт зациклиться на циклической `cause`. */
const CHAIN_LENGTH = 4

/* Ошибка бывает и простым объектом (так их шлёт pg-boss), и чужим значением с падающим геттером: одно нечитаемое поле не
   должно прятать остальные. */
function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  try {
    return Reflect.get(value, key)
  } catch {
    return undefined
  }
}

function textOf(value: unknown): string {
  const message = typeof value === 'string' ? value : fieldOf(value, 'message')
  return typeof message === 'string' ? message.toLowerCase() : ''
}

function isTransientLink(link: unknown, text: string): boolean {
  const codes = [fieldOf(link, 'code'), fieldOf(link, 'errno')].filter((code) => typeof code === 'string')
  if (codes.some((code) => Object.hasOwn(TRANSIENT_CODES, code) || CONNECTION_EXCEPTION.test(code))) return true
  /* Ответ сервера цитирует значения запроса: «connection reset» в нём мог написать и пользователь. */
  if (codes.some((code) => SQLSTATE.test(code))) return false
  return TRANSIENT_FRAGMENTS.some((fragment) => text.includes(fragment))
}

/** Ошибка соединения с Postgres или пулером, которая проходит сама. Смотрит `code`, `errno`, текст и цепочку `cause`; любое
 *  значение, которое не удалось прочитать, — не транзиент. Не бросает: стоит на пути обработки ошибок. */
export function isTransientPgError(error: unknown): boolean {
  let transient = false
  let link = error
  for (let depth = 0; depth < CHAIN_LENGTH && link !== undefined && link !== null; depth += 1) {
    const text = textOf(link)
    /* Текст DrizzleQueryError — сам запрос с параметрами, причина — в его `cause`. */
    if (!text.startsWith('failed query:')) {
      if (PERMANENT_FRAGMENTS.some((fragment) => text.includes(fragment))) return false
      transient ||= isTransientLink(link, text)
    }
    link = fieldOf(link, 'cause')
  }
  return transient
}

const QUIET_MS = 60_000

/** Минута тишины для обрывов соединения. Эпизод открывает обрыв, пришедший через минуту и больше после предыдущего; тишина
 *  отсчитывается от его начала, поэтому затяжной сбой не прячется. Зовётся на каждый обрыв, даже если строку съест ограничитель:
 *  эпизод кончается по тишине, а не по числу записей. */
export function createTransientGate(): () => boolean {
  let episode: { start: number; last: number } | undefined
  return () => {
    const now = Date.now()
    if (episode === undefined || now - episode.last >= QUIET_MS) episode = { start: now, last: now }
    episode.last = now
    return now - episode.start < QUIET_MS
  }
}
