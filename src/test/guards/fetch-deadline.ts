import { definePlacesGuard } from './guard.ts'
import { findCalls, topLevel } from './source.ts'

/* Глобалы, а не методы: `ctx.fetch(…)` отвечает за свой срок сам. */
const REQUEST = /(?<![\w$.#])(?:\$?fetch|ofetch)(?:\.create)?(?:<[^()]*>)?\(/gu
/* `async fetch(request) {` — объявление метода. */
const DECLARED = /^\)\s*(?::[^=;{]*)?\{/u
/* Ключ, а не слово в значении. */
const TIMEOUT = /(?:^|,)\s*timeout\s*(?=[:,]|$)/u

/**
 * У исходящего запроса есть срок, и до конца ответа. Адресата, который принял соединение и молчит, Bun сам ждёт пять минут, а того, кто шлёт по
 * капле, — без конца. Человеку раньше ответит обрывом шлюз, задача съест свой бюджет, и ни отказа, ни записи в журнале не останется.
 *
 * `timeout` у ofetch 1.5 — не срок: таймер гаснет, как только пришли заголовки, и зависшее тело ждут так же.
 */
export const fetchDeadlineGuard = definePlacesGuard('Исходящие запросы', 'у каждого есть срок', (project) =>
  project.files('{app,layers,server,shared}/**/*.{ts,vue}').flatMap((file) => {
    const source = project.source(file)
    return findCalls(source, REQUEST).flatMap(({ line, start, close, args: [address = '', second = '{}'] }) => {
      /* У `.create` настройки стоят первыми. */
      const isClient = address.startsWith('{')
      const options = isClient ? address : second
      /* Настройки из переменной по месту вызова не видны. */
      if (!options.startsWith('{') || DECLARED.test(source.bare.slice(close, close + 200))) return []

      const own = topLevel(options)
      if (!source.bare.startsWith('fetch', start) && TIMEOUT.test(own)) {
        return [
          `${file}:${line}: timeout кончается на заголовках, тело ждёт без срока — signal: timeoutSignal(…) из /errors, на сервере AbortSignal.timeout(…), свой на каждый запрос`,
        ]
      }
      /* В браузере о молчащем сервере говорит полоска, а свой маршрут Nitro зовёт внутри процесса. */
      const isOutgoing = !isClient && file.startsWith('server/') && !/^["'`]\//u.test(address)
      return isOutgoing && !/\bsignal\b|\.\.\./u.test(own)
        ? [`${file}:${line}: запрос без срока — signal: AbortSignal.timeout(…)`]
        : []
    })
  }),
)
