import type { BunInspectOptions } from 'bun'

import { SECRETS, SECRET_COLUMN, SECRET_NAME, type TextRule, applyRules } from '../../privacy.ts'
import { attempt, isPlainObject } from './logger-report.ts'

/* Query запроса наружу: в ней бывают ключи и личные данные. ofetch пишет адрес в текст ошибки (`[POST] "адрес": …`), Bun — в поле `path`.
   Кавычка внутри адреса экранирована. Когда текст ошибки сам напечатан строкой в поле объекта, все кавычки в нём экранированы на уровень
   глубже. Нет закрывающей кавычки — текст обрезан: тогда до конца. */
const REQUEST_QUERY: TextRule = [
  /(?<address>(?:\[[A-Z]+\]|\bpath:(?= \\*"\w+:\/\/)) (?<escape>\\*)"[^"?]*)\?.*?(?=(?<!\\)\k<escape>?"|$)/gsu,
  '$<address>',
]
/* Значение поля с говорящим именем в напечатанном объекте или JSON, строкой или списком. Экранирование и обрыв — как выше. Пустая строка
   остаётся: «токен не задан» — это причина сбоя, а не секрет. Конец адреса — не имя: в `"https://…/token": 401` код ответа нужен. */
const NAMED = String.raw`(?<name>${SECRET_NAME}(?<=(?:^|[\s{,"])[\w-]{1,80})\\*"?\s*:\s*)`
const NAMED_SECRETS: readonly TextRule[] = [
  [
    new RegExp(String.raw`${NAMED}\[\s*(?<escape>\\*)".*?(?:(?<!\\)\k<escape>"\s*,?\s*\]|$)`, 'gisu'),
    '$<name>$<escape>"[Filtered]$<escape>"',
  ],
  [
    new RegExp(String.raw`${NAMED}(?:\d+|(?<escape>\\*)"(?!\k<escape>").*?(?:(?<!\\)\k<escape>"|$))`, 'gisu'),
    '$<name>$<escape>"[Filtered]$<escape>"',
  ],
]

/* Параметры упавшего запроса, если он касается столбца с секретом: по токену сессии входят ещё месяц. Сначала — текст ошибки Drizzle, как есть
   и внутри строки, потом — её поля. Столбец ищет lookahead: он не перебирает, и чужой длинный текст процесс не займёт. Остальным запросам параметры оставлены: по ним ищут причину. */
function failedQuery(newline: string, end: string): TextRule {
  const params = String.raw`${newline}\s*params: `
  const sql = `(?:(?!${params}|Failed query: )[^])*`
  return [
    new RegExp(
      String.raw`(?<query>Failed query: (?=${sql}?${SECRET_COLUMN})${sql}${params})[^]*?(?=${newline}\s*(?:query:|at )|${end}$)`,
      'giu',
    ),
    '$<query>[Filtered]',
  ]
}
const SQL = String.raw`(?:(?!(?<!\\)\k<escape>")[^])*`
const QUERY_PARAMS: readonly TextRule[] = [
  failedQuery(String.raw`\n`, ''),
  failedQuery(String.raw`\\+n`, String.raw`(?<!\\)"|`),
  [
    new RegExp(
      String.raw`(?<query>\bquery\\*"?:\s*(?<escape>\\*)"(?=${SQL}?${SECRET_COLUMN})${SQL}\k<escape>",\s*\\*"?params\\*"?:\s*)\[[^]*?\](?=\s*,?\s*(?:\n|\}|$))`,
      'giu',
    ),
    '$<query>[Filtered]',
  ],
]
const RULES = [...SECRETS, REQUEST_QUERY, ...QUERY_PARAMS, ...NAMED_SECRETS]

/** Строка события или журнала сервера без секретов. `field` — поле события, в котором она лежит. */
export function cleanText(text: string, field?: string): string {
  const clean = applyRules(text, RULES)
  return field === 'path' ? clean.replace(/^(?<address>\w+:\/\/[^?]*)\?.*$/su, '$<address>') : clean
}

/* Глубина, с которой печатает сама консоль Bun. */
const LIKE_CONSOLE: BunInspectOptions = { depth: 2 }

/* Ошибку `Bun.inspect` печатает как все методы консоли, кроме `warn`: у того нет кадра исходника, а безымянная ошибка названа `warn`. */
const SOURCE_FRAME = String.raw`(?<=^|[:[,] ) *\d+ \| .*\n(?: *\d+ \| .*\n)* *\^\n`
const FRAMES = new RegExp(SOURCE_FRAME, 'gmu')
const LIKE_WARN: readonly TextRule[] = [
  [new RegExp(`${SOURCE_FRAME}error(?=:)`, 'gmu'), 'warn'],
  [FRAMES, ''],
]

/* Печатать саму ошибку, чтобы узнать, есть ли что прятать, дорого: ради кадра исходника Bun просматривает файл сборки, это миллисекунды. Её
   поля обычным объектом дают тот же текст без кадра. `Set` обходит и добавленное по дороге, а цикл причин — один раз. */
function hasSecrets(argument: unknown): boolean {
  const values = new Set([argument])
  for (const value of values) {
    let part = value
    if (value instanceof Error && !(Bun.inspect.custom in value)) {
      const { stack, message, cause } = value
      part = Object.assign({}, Reflect.get(value, 'errors'), value, { stack, message, cause })
    }
    if (isPlainObject(part)) {
      const fields = Object.entries(part)
      for (const [, item] of fields) if (item instanceof Error) values.add(item)
      part = Object.fromEntries(fields.filter(([, item]) => !(item instanceof Error)))
    }
    const text = Bun.inspect(part, LIKE_CONSOLE)
    if (cleanText(text) !== text) return true
  }
  return false
}

/** Аргумент для `console[method]`: он сам, если прятать нечего, иначе — текст, который напечатала бы консоль, но без секретов. */
export function printable(argument: unknown, method: string): unknown {
  if (typeof argument === 'string') return cleanText(argument)
  if (attempt(() => hasSecrets(argument)) === false) return argument
  const text = attempt(() => cleanText(Bun.inspect(argument, LIKE_CONSOLE)))
  if (text === undefined) return argument
  return method === 'warn' ? applyRules(text, LIKE_WARN) : text
}

/**
 * Запись журнала прода одной строкой: сборщик режет вывод контейнера по переводам строк, и по тексту записи не нашлись бы её поля. Кадра
 * исходника нет: в проде это код сборки, а место ошибки называет стек.
 */
export function printableLine(values: readonly unknown[]): string {
  const parts = values.map((value) => {
    /* Чистим по одному: у обрезанного адреса нет закрывающей кавычки, и он унёс бы с собой остальные аргументы. */
    if (typeof value === 'string') return cleanText(value)
    const text = attempt(() => Bun.inspect(value, { ...LIKE_CONSOLE, compact: true })) ?? '[не прочитать]'
    return cleanText(text.replace(FRAMES, ''))
  })
  return parts.join(' ').replaceAll(/\s*\n\s*/gu, String.raw`\n `)
}
