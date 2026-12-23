/* ЧТО ВЫРЕЗАЕТСЯ из события Sentry и строки журнала. SDK прячет значения по говорящему имени только в данных запроса (заголовки, cookie,
   query), а здесь — остальное: аргументы логгера, поля ошибок, тексты.

   Правила браузера исполняет и ES5-скрипт раннего отчёта (build/early-beacon.ts), поэтому в них нет ни именованных групп, ни lookbehind, ни
   флага `u`. */

export type TextRule = readonly [pattern: RegExp, replacement: string]

/** Секреты, которые видно по форме. */
export const SECRETS: readonly TextRule[] = [
  /* Токен бота Telegram стоит в пути адреса. UUID после `bot<число>:` — не токен. */
  [/bot\d+(?::|%(?:25)*3A)(?![\da-f]{8}-[\da-f]{4}-)[\w-]{30,}/gi, 'bot[Filtered]'],
  /* Строка запуска Telegram Mini App: по ней входят ещё сутки. Апостроф бывает в имени и значение не заканчивает. Поля после `&` — та же
     строка в раскодированном виде (`route.hash`): подпись в ней последняя. */
  [
    /tgWebAppData(?:=|%(?:25)*3D)[^&\s"\\]*(?:&(?:query_id|user|receiver|chat|chat_type|chat_instance|start_param|can_send_after|auth_date|hash|signature)=[^&\s"\\]*)*/gi,
    'tgWebAppData=[Filtered]',
  ],
  /* Та же строка без имени (`WebApp.initData`) и ответ Telegram Login. Пропуском их делает подпись; узнаётся она рядом с временем входа, а сами
     по себе 64 шестнадцатеричных знака — обычный SHA-256. */
  [
    // oxlint-disable-next-line prefer-named-capture-group -- именованных групп в ES5 нет
    /(auth_date(?:=|%(?:25)*3D)\d+[^\s"\\]*?(?:&|%(?:25)*26)hash(?:=|%(?:25)*3D))[\da-f]{64}/gi,
    '$1[Filtered]',
  ],
  /* Пароль в адресе: `postgresql://user:пароль@host`. */
  // oxlint-disable-next-line prefer-named-capture-group -- именованных групп в ES5 нет
  [/(:\/\/[^\s:/?#@"\\]*:)[^\s/?#@"\\]+@/g, '$1[Filtered]@'],
]

/** Имя поля, в котором лежит секрет, — по его концу: `accessToken`, `x-api-key`, `SMTP_PASS`. `inputTokens` и `secretName` — не секреты. */
export const SECRET_NAME =
  '(?:token|secret|password|passwd|passphrase|authorization|cookie|(?:api|access|private)[-_]?key|(?:\\b|_|db|smtp|user)pass|(?:\\b|_)otp)'
const SECRET_FIELD = new RegExp(`${SECRET_NAME}$`, 'iu')

/** Имя в кавычках, по которому запрос к базе касается секрета: столбец (`"token"`) или таблица кодов Better Auth. */
export const SECRET_COLUMN = `"(?:\\w*${SECRET_NAME}|verifications?)\\\\*"`
const SECRET_QUERY = new RegExp(SECRET_COLUMN, 'iu')

/* Ошибка Drizzle: `query` и `params` лежат рядом, и имени у значения нет. */
const hasSecretParams = (value: object): boolean =>
  'params' in value && 'query' in value && typeof value.query === 'string' && SECRET_QUERY.test(value.query)

/* Фрагмент любого адреса, полного или от корня. Браузер не отдаёт его даже своему серверу: там бывают токены входа. Решётку выражение ищет
   раньше слеша: иначе картинка в `data:` на пару мегабайт вешала бы вкладку на секунду. */
// oxlint-disable-next-line prefer-named-capture-group -- именованных групп в ES5 нет
const FRAGMENT: TextRule = [/((?:^|[\s"#])(?=[^\s"#]*#)(?:[^\s"#]*[^\w\s"#])?\/[^\s"#]*)#[^\s"]*/g, '$1']

export const BROWSER_RULES: readonly TextRule[] = [FRAGMENT, ...SECRETS]

export function applyRules(text: string, rules: readonly TextRule[]): string {
  let clean = text
  for (const [pattern, replacement] of rules) clean = clean.replace(pattern, replacement)
  return clean
}

type CleanString = (text: string, field?: string) => string

/** То же значение, но каждая строка в нём, включая имена полей, прошла через `clean`. Экземпляры классов — служебные поля SDK — не трогает. */
export function cleanStrings<T>(value: T, clean: CleanString, field?: string): T
export function cleanStrings(value: unknown, clean: CleanString, field?: string): unknown {
  if (field !== undefined && SECRET_FIELD.test(field)) {
    if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return '[Filtered]'
    if (Array.isArray(value)) return value.map((item: unknown) => cleanStrings(item, clean, field))
  }
  if (typeof value === 'string') return clean(value, field)
  if (Array.isArray(value)) return value.map((item: unknown) => cleanStrings(item, clean))
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value
  const isSecretQuery = hasSecretParams(value)
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      clean(name),
      isSecretQuery && name === 'params' ? '[Filtered]' : cleanStrings(item, clean, name),
    ]),
  )
}

/** Событие браузера: `beforeSend` получает его уже сведённым к простым данным. */
export function cleanBrowserEvent<T>(event: T): T {
  return cleanStrings(event, (text) => applyRules(text, BROWSER_RULES))
}
