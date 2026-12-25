import { definePlacesGuard } from './guard.ts'
import { findCalls, topLevel } from './source.ts'

/* Глобалы, а не методы: `ctx.fetch(…)` отвечает за свой срок сам. */
const REQUEST = /(?<![\w$.#])\$?fetch(?:<[^()]*>)?\(/gu
/* `async fetch(request) {` — объявление метода. */
const DECLARED = /^\)\s*(?::[^=;{]*)?\{/u

/**
 * У исходящего запроса есть срок. Адресата, который принял соединение и молчит, Bun сам ждёт пять минут, а того, кто шлёт по капле, — без конца.
 * Человеку раньше ответит обрывом шлюз, задача съест свой бюджет, и ни отказа, ни записи в журнале не останется.
 */
export const fetchDeadlineGuard = definePlacesGuard('Исходящие запросы', 'у каждого есть срок', (project) =>
  project.files('server/**/*.ts').flatMap((file) => {
    const source = project.source(file)
    return findCalls(source, REQUEST)
      .filter(({ close, args: [address = '', options = '{}'] }) => {
        if (DECLARED.test(source.bare.slice(close, close + 200))) return false
        /* Свой маршрут Nitro зовёт внутри процесса, а настройки из переменной по месту вызова не видны. */
        if (/^["'`]\//u.test(address) || !options.startsWith('{')) return false
        return !/\b(?:signal|timeout)\b|\.\.\./u.test(topLevel(options))
      })
      .map(({ line }) => `${file}:${line}: запрос без срока — signal: AbortSignal.timeout(…), у $fetch — timeout`)
  }),
)
