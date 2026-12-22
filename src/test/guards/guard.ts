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
