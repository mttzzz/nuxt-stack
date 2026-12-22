import type { Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, type Rules, staleExceptions } from './guard.ts'
import { handlerFiles } from './imports.ts'
import { findCalls, lineOf } from './source.ts'

export interface MutationFramesOptions {
  /** Функции, которые шлют кадр: `['emitInvalidate', 'emitUpsert', 'emitProject*']`. */
  call: readonly string[]
  /** Файлы мутаций без кадра и причина: строк не меняет, кадр шлёт вызываемая служба, экран сам опрашивает состояние. */
  except?: Exceptions
  /** Фабрики ручек, которые шлют кадр сами: `['createReorderEndpoint']`. */
  wrappers?: readonly string[]
}

/* Плагины тоже пишут читаемые строки — фоновой работой. */
const MUTATIONS = ['server/{api,routes}/**/*.{post,put,patch,delete}.ts', 'server/plugins/**/*.ts']

const callOf = (names: readonly string[]): RegExp => {
  const alternatives = names.map((name) => name.replaceAll('$', String.raw`\$`).replaceAll('*', String.raw`[\w$]*`))
  return new RegExp(String.raw`(?<![\w$])(?:${alternatives.join('|')})\s*(?:<[^()]*>)?\s*\(`, 'gu')
}

/**
 * Кадр после каждой мутации. Свежесть экранов у тех, кто их уже открыл, держится на кадрах, и мутация без кадра молчит: данные
 * меняются, а чужая вкладка показывает старые до перезагрузки. Кадр — после COMMIT: из транзакции он обещает клиенту то, чего в базе ещё
 * нет, а после отката оставляет фантом.
 */
export const mutationFramesGuard = defineGuard(
  'Кадр после мутации',
  /* Через rest, а не `options?`: `stackGuards` считает настройки обязательными по `rules.length`. */
  (project: Checkout, ...[options]: [options?: MutationFramesOptions]): Rules => {
    if (options === undefined) return {}
    const { call, except = {}, wrappers = [] } = options
    const covering = callOf([...call, ...wrappers])
    const publishing = callOf(call)

    const silent = (): string[] => {
      const files = MUTATIONS.flatMap((pattern) => project.files(pattern))
      if (files.length === 0) throw new Error('server/: не найдено ни одной мутации — проверять нечего')
      return files.filter(
        (file) => !handlerFiles(project, file).some((part) => project.source(part).bare.search(covering) >= 0),
      )
    }

    return {
      'каждая мутация шлёт кадр': () =>
        silent()
          .filter((file) => !(file in except))
          .map((file) => `${file}: нет ${call.join(', ')} — пошлите кадр после записи или объясните причину в except`),
      'кадр — после коммита'() {
        return project.files('server/**/*.ts').flatMap((file) => {
          const source = project.source(file)
          const transactions = findCalls(source, /\.transaction\s*(?:<[^()]*>)?\s*\(/gu)
          return [...source.bare.matchAll(publishing)]
            .filter(({ index }) => transactions.some(({ open, close }) => index > open && index < close))
            .map(({ index }) => `${file}:${lineOf(source.code, index)}: кадр внутри транзакции — шлите после COMMIT`)
        })
      },
      'исключения ещё нужны': () => staleExceptions(except, silent()),
    }
  },
)
