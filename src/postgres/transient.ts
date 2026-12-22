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
  ECONNREFUSED: true,
  ECONNRESET: true,
  EPIPE: true,
  '57P01': true,
  '57P02': true,
  '57P03': true,
}
const CONNECTION_EXCEPTION = /^08[0-9A-Z]{3}$/u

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

function isTransientLink(link: unknown): boolean {
  const text = textOf(link)
  if (TRANSIENT_FRAGMENTS.some((fragment) => text.includes(fragment))) return true
  return ['code', 'errno'].some((key) => {
    const code = fieldOf(link, key)
    return typeof code === 'string' && (Object.hasOwn(TRANSIENT_CODES, code) || CONNECTION_EXCEPTION.test(code))
  })
}

/** Ошибка соединения с Postgres или пулером, которая проходит сама. Смотрит текст, `code`, `errno` и цепочку `cause`; любое
 *  значение, которое не удалось прочитать, — не транзиент. Не бросает: стоит на пути обработки ошибок. */
export function isTransientPgError(error: unknown): boolean {
  let transient = false
  let link = error
  for (let depth = 0; depth < CHAIN_LENGTH && link !== undefined && link !== null; depth += 1) {
    const text = textOf(link)
    if (PERMANENT_FRAGMENTS.some((fragment) => text.includes(fragment))) return false
    transient ||= isTransientLink(link)
    link = fieldOf(link, 'cause')
  }
  return transient
}
