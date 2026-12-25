import { describe, it } from 'bun:test'

import { checkout, type Checkout } from './checkout.ts'

/** Нарушения правила: каждая строка называет место и говорит, что исправить. Пусто — порядок. */
export type Check = () => readonly string[] | Promise<readonly string[]>

/** Правила гарда: название случая → проверка. Файлы читает проверка, а не сборка списка: сбой чтения красит только своё правило. */
export type Rules = Record<string, Check>

export interface Guard<Args extends unknown[]> {
  (...args: Args): void
  title: string
  rules: (project: Checkout, ...args: Args) => Rules
}

/* Типовая проверка фильтров запускает компилятор на всём сервере. */
const TIMEOUT_MS = 60_000

/** Гард — функция, которая заводит случаи `bun:test` для проекта в рабочем каталоге. */
export function defineGuard<Args extends unknown[]>(
  title: string,
  rules: (project: Checkout, ...args: Args) => Rules,
): Guard<Args> {
  function register(...args: Args): void {
    describe(title, () => {
      for (const [name, check] of Object.entries(rules(checkout(process.cwd()), ...args))) {
        it(
          name,
          async () => {
            const violations = await check()
            if (violations.length > 0) throw new Error(`\n${violations.map((line) => `  ✖ ${line}`).join('\n')}`)
          },
          TIMEOUT_MS,
        )
      }
    })
  }
  return Object.assign(register, { title, rules })
}

/** Исключения с причинами: ключ — файл или имя, значение — почему ему можно. */
export type Exceptions = Readonly<Record<string, string>>

/** Исключения, которые больше ничего не исключают: список обязан сокращаться вместе с кодом. */
export function staleExceptions(exceptions: Exceptions, needed: Iterable<string>): string[] {
  const live = new Set(needed)
  return Object.keys(exceptions)
    .filter((key) => !live.has(key))
    .map((key) => `${key}: исключение больше не нужно — уберите его`)
}

export interface PlacesOptions {
  /** Сколько таких мест было, когда гард подключили. Дальше число только уменьшается. */
  known?: number
  /** Файлы, где так и задумано, и почему. A key that ends with `/` is a whole directory. */
  except?: Exceptions
}

/**
 * Гард по местам в коде: `find` называет каждое строкой `файл:строка: что исправить`. Чинить все в день подключения не нужно: проект записывает,
 * сколько их, новое место красит тест, а исправленное просит снизить число.
 */
export function definePlacesGuard(
  title: string,
  rule: string,
  find: (project: Checkout) => readonly string[],
): Guard<[options?: PlacesOptions]> {
  return defineGuard(title, (project, { known = 0, except = {} }: PlacesOptions = {}) => {
    let found: readonly string[] | undefined
    const places = (): readonly string[] => (found ??= find(project))
    const fileOf = (place: string): string => place.slice(0, place.indexOf(':'))
    const keys = Object.keys(except)
    const isUnder = (file: string, key: string): boolean => (key.endsWith('/') ? file.startsWith(key) : file === key)
    return {
      [rule]() {
        const own = places().filter((place) => !keys.some((key) => isUnder(fileOf(place), key)))
        if (own.length < known) return [`мест осталось ${own.length} — снизьте known: ${known} до ${own.length}`]
        if (own.length === known) return []
        return known === 0 ? own : [`мест ${own.length}, а известных ${known} — новое среди этих:`, ...own]
      },
      'исключения ещё нужны': () =>
        staleExceptions(
          except,
          keys.filter((key) => places().some((place) => isUnder(fileOf(place), key))),
        ),
    }
  })
}
