/* WHAT IS CUT OUT of a Sentry event and a log line. The SDK hides values by a telling name only in request data (headers, cookies, query),
   and the rest is here: logger arguments, error fields, texts.

   The browser rules are also executed by the ES5 script of the early report (build/early-beacon.ts), so they have no named groups, no
   lookbehind, no `u` flag. */

export type TextRule = readonly [pattern: RegExp, replacement: string]

/** Secrets recognizable by their shape. */
export const SECRETS: readonly TextRule[] = [
  /* A Telegram bot token sits in the URL path. A UUID after `bot<number>:` is not a token. */
  [/bot\d+(?::|%(?:25)*3A)(?![\da-f]{8}-[\da-f]{4}-)[\w-]{30,}/gi, 'bot[Filtered]'],
  /* Telegram Mini App launch string: it allows login for another day. A name can contain an apostrophe,
     which does not end the value. The fields after `&` are the same string in decoded form (`route.hash`):
     the signature comes last in it. */
  [
    /tgWebAppData(?:=|%(?:25)*3D)[^&\s"\\]*(?:&(?:query_id|user|receiver|chat|chat_type|chat_instance|start_param|can_send_after|auth_date|hash|signature)=[^&\s"\\]*)*/gi,
    'tgWebAppData=[Filtered]',
  ],
  /* The same string without a name (`WebApp.initData`) and the Telegram Login response. It is the signature
     that makes them an access credential; the signature is recognized by the login time next to it, while
     64 hex characters on their own are an ordinary SHA-256. */
  [
    // oxlint-disable-next-line prefer-named-capture-group -- ES5 has no named groups
    /(auth_date(?:=|%(?:25)*3D)\d+[^\s"\\]*?(?:&|%(?:25)*26)hash(?:=|%(?:25)*3D))[\da-f]{64}/gi,
    '$1[Filtered]',
  ],
  /* A password inside an address: between `user:` and `@host`. */
  // oxlint-disable-next-line prefer-named-capture-group -- ES5 has no named groups
  [/(:\/\/[^\s:/?#@"\\]*:)[^\s/?#@"\\]+@/g, '$1[Filtered]@'],
]

/** The name of a field that holds a secret is recognized by its ending: `accessToken`, `x-api-key`, `SMTP_PASS`.
 * `inputTokens` and `secretName` are not secrets. */
export const SECRET_NAME =
  '(?:token|secret|password|passwd|passphrase|authorization|cookie|(?:api|access|private)[-_]?key|(?:\\b|_|db|smtp|user)pass|(?:\\b|_)otp)'
const SECRET_FIELD = new RegExp(`${SECRET_NAME}$`, 'iu')

/* The fragment of any address, full or root-relative. The browser does not send it even to its own server: login tokens can be there. The
   expression looks for the hash sign before the slash: otherwise a couple-of-megabytes image in `data:` would hang the tab for a second. */
// oxlint-disable-next-line prefer-named-capture-group -- ES5 has no named groups
const FRAGMENT: TextRule = [/((?:^|[\s"#])(?=[^\s"#]*#)(?:[^\s"#]*[^\w\s"#])?\/[^\s"#]*)#[^\s"]*/g, '$1']

export const BROWSER_RULES: readonly TextRule[] = [FRAGMENT, ...SECRETS]

/** An address parameter with a telling name. The SDK itself cleans the current page address this way, by the same list of names; this one is
 * for what happened before it. */
export const SECRET_QUERY: TextRule = [
  // oxlint-disable-next-line prefer-named-capture-group -- ES5 has no named groups
  /([?&][^\s"=&#]{0,80}(?:auth|token|secret|session|passw|pwd|key|jwt|bearer|sso|saml|[cx]srf|credentials|sid|identity|cookie)[^\s"=&#]{0,80}=)[^\s"&#]+/gi,
  '$1[Filtered]',
]

export function applyRules(text: string, rules: readonly TextRule[]): string {
  let clean = text
  for (const [pattern, replacement] of rules) clean = clean.replace(pattern, replacement)
  return clean
}

type CleanString = (text: string, field?: string) => string

/** The same value, but every string in it, including field names, is passed through `clean`.
 * Leaves class instances (SDK internal fields) untouched. */
export function cleanStrings<T>(value: T, clean: CleanString, field?: string): T
export function cleanStrings(value: unknown, clean: CleanString, field?: string): unknown {
  if (field !== undefined && SECRET_FIELD.test(field)) {
    if ((typeof value === 'number' && /^\d{4,}$/u.test(String(value))) || (typeof value === 'string' && value !== ''))
      return '[Filtered]'
    if (Array.isArray(value)) return value.map((item: unknown) => cleanStrings(item, clean, field))
  }
  if (typeof value === 'string') return clean(value, field)
  if (Array.isArray(value)) return value.map((item: unknown) => cleanStrings(item, clean))
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [clean(name), cleanStrings(item, clean, name)]))
}

/** A browser event: `beforeSend` receives it already reduced to plain data. */
export function cleanBrowserEvent<T>(event: T): T {
  return cleanStrings(event, (text) => applyRules(text, BROWSER_RULES))
}
