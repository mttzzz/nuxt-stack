import type { Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, type Rules, staleExceptions } from './guard.ts'
import { handlerFiles } from './imports.ts'
import { findCalls, lineOf } from './source.ts'

export interface MutationFramesOptions {
  /** Functions that send a frame: `['emitInvalidate', 'emitUpsert', 'emitProject*']`. */
  call: readonly string[]
  /** Mutation files with no frame, and why: changes no rows, the called service sends the frame, the screen polls the state itself. */
  except?: Exceptions
  /** Endpoint factories that send the frame themselves: `['createReorderEndpoint']`. */
  wrappers?: readonly string[]
}

/* Plugins also write rows that are read, through background work. */
const MUTATIONS = ['server/{api,routes}/**/*.{post,put,patch,delete}.ts', 'server/plugins/**/*.ts']

const callOf = (names: readonly string[]): RegExp => {
  const alternatives = names.map((name) => name.replaceAll('$', String.raw`\$`).replaceAll('*', String.raw`[\w$]*`))
  return new RegExp(String.raw`(?<![\w$])(?:${alternatives.join('|')})\s*(?:<[^()]*>)?\s*\(`, 'gu')
}

/**
 * A frame after every mutation. Screens stay fresh for those who already have them open only thanks to frames,
 * and a mutation without a frame is silent: the data changes, while another user's tab shows the old data
 * until reload. The frame goes after COMMIT: from inside a transaction it promises the client something that
 * is not in the database yet, and after a rollback it leaves a phantom.
 */
export const mutationFramesGuard = defineGuard(
  'Кадр после мутации',
  /* Via rest, not `options?`: `stackGuards` treats options as required based on `rules.length`. */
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
