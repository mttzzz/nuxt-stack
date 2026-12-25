import { describe, it } from 'bun:test'

import { checkout, type Checkout } from './checkout.ts'

/** Rule violations: each line names the place and says what to fix. Empty means all is well. */
export type Check = () => readonly string[] | Promise<readonly string[]>

/** Guard rules: case name → check. The check reads the files, not the list builder: a failed read turns only its own rule red. */
export type Rules = Record<string, Check>

export interface Guard<Args extends unknown[]> {
  (...args: Args): void
  title: string
  rules: (project: Checkout, ...args: Args) => Rules
}

/* The type-aware check of filters runs the compiler over the whole server. */
const TIMEOUT_MS = 60_000

/** A guard is a function that registers `bun:test` cases for the project in the working directory. */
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

/** Exceptions with reasons: the key is a file or a name, the value is why it is allowed. */
export type Exceptions = Readonly<Record<string, string>>

/** Exceptions that no longer exempt anything: the list must shrink along with the code. */
export function staleExceptions(exceptions: Exceptions, needed: Iterable<string>): string[] {
  const live = new Set(needed)
  return Object.keys(exceptions)
    .filter((key) => !live.has(key))
    .map((key) => `${key}: исключение больше не нужно — уберите его`)
}

export interface PlacesOptions {
  /** How many such places there were when the guard was added. From then on the number only goes down. */
  known?: number
  /** Files where this is intentional, and why. A key that ends with `/` is a whole directory. */
  except?: Exceptions
}

/**
 * A guard for places in code: `find` reports each one as a `file:line: what to fix` string. There is no need
 * to fix them all on the day of adoption: the project records how many there are, a new place turns the test
 * red, and a fixed one makes it ask to lower the number.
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
