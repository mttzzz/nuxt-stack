import { posix } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { at, type Checkout, list, record } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import format from './oxfmtrc.json' with { type: 'json' }

const CONFIG = '.oxlintrc.json'
const FORMAT = '.oxfmtrc.json'

const REQUIRED: Readonly<Record<string, unknown>> = {
  'categories.correctness': 'error',
  'categories.suspicious': 'error',
  'categories.perf': 'error',
  /* `bun fmt` owns the style. */
  'categories.pedantic': 'off',
  'categories.style': 'off',
  'options.denyWarnings': true,
  'options.typeAware': true,
  'options.reportUnusedDisableDirectives': 'error',
}
/* `bun lint` gets everything else through `extends`, but reads this only from the config itself. */
const NOT_INHERITED = 'options.reportUnusedDisableDirectives'
const OWN_WITH_EXTENDS: Readonly<Record<string, unknown>> = {
  'env.browser': true,
  'env.node': true,
  'env.es2025': true,
}
const IGNORED = ['node_modules', '.nuxt', '.output', 'dist']
const PRESET = './node_modules/@mttzzz/nuxt-stack/oxlint.json'
/* Not our code or not code: anything else silently drops out of the check, and "lint is green" means different things across projects. */
const NOT_OURS = new Set([...IGNORED, '.tmp', '.lane', '.data', 'drizzle', '**/*.md'])
/* `drizzle/**`, `drizzle/**\/*.ts` — the same directory. */
const directory = (pattern: string): string => pattern.replace(/(?:\/\*\*)?(?:\/\*\.\w+|\/\*\*)?\/?$/u, '') || pattern

/* Rules of disabled categories: they get re-enabled one by one, and each project's config becomes its own again. */
const NOISE =
  /(?:^|\/)(?:no-magic-numbers|sort-keys|id-length|no-ternary|no-null|strict-boolean-expressions|prefer-readonly-parameter-types|no-explicit-any)$/u

/* The level: on its own or first in a list with options. */
const isWeak = (level: unknown): boolean => ['off', 'allow', 'warn', 0, 1].includes((list(level)[0] ?? level) as never)

/* Rules the project itself disabled or downgraded: in the config, its `overrides` and bases except the shared one. */
function weakened(project: Checkout, file: string): string[] {
  const config = project.jsonc(file)
  return [
    ...[config, ...list(at(config, 'overrides'))]
      .flatMap((section) => Object.entries(record(at(section, 'rules'))))
      .filter(([, level]) => isWeak(level))
      .map(([rule]) => rule),
    ...list(at(config, 'extends'))
      .map(String)
      .filter((base) => base !== PRESET)
      .flatMap((base) => weakened(project, posix.join(posix.dirname(file), base))),
  ]
}

/* The value at the path, from the config itself or what it extends; `extends` paths are relative to their file. */
function effective(project: Checkout, file: string, path: string): unknown {
  const config = project.jsonc(file)
  const own = at(config, path)
  if (own !== undefined) return own
  return list(at(config, 'extends'))
    .map((base) => effective(project, posix.join(posix.dirname(file), String(base)), path))
    .findLast((value) => value !== undefined)
}

/**
 * Every project's lint rests on the shared config and sees all of the project's code. `ignored`: what else is
 * excluded and why: someone else's copy, a build by another tool. `weakened`: which shared rule the project
 * dropped and why.
 */
export const lintConfigGuard = defineGuard(
  'Настройки линта',
  (project, { ignored = {}, weakened: allowed = {} }: { ignored?: Exceptions; weakened?: Exceptions } = {}) => ({
    'основа — общий конфиг пакета'() {
      return list(at(project.jsonc(CONFIG), 'extends')).includes(PRESET) ? [] : [`${CONFIG}: extends: ["${PRESET}"]`]
    },
    'исключено только чужое и сгенерированное'() {
      const own = list(at(project.jsonc(CONFIG), 'ignorePatterns'))
        .map(String)
        .filter((pattern) => !NOT_OURS.has(pattern) && !NOT_OURS.has(directory(pattern)))
      return [
        ...own
          .filter((pattern) => !ignored[pattern])
          .map(
            (pattern) =>
              `${CONFIG}: ignorePatterns: «${pattern}» — уберите или назовите причину: lintConfig: { ignored }`,
          ),
        ...staleExceptions(ignored, own),
      ]
    },
    'общие правила не ослаблены'() {
      const own = [...new Set(weakened(project, CONFIG))]
      return [
        ...own
          .filter((rule) => !allowed[rule])
          .map((rule) => `${CONFIG}: ${rule} снято — верните или назовите причину: lintConfig: { weakened }`),
        ...staleExceptions(allowed, own),
      ]
    },
    'категории и строгость — общие'() {
      const config = project.jsonc(CONFIG)
      return Object.entries(REQUIRED)
        .filter(([path, value]) => {
          const found = path === NOT_INHERITED ? at(config, path) : effective(project, CONFIG, path)
          return found !== value
        })
        .map(([path, value]) => `${CONFIG}: ${path}: ${JSON.stringify(value)}`)
    },
    'то, чего extends не приносит, — в самом конфиге'() {
      const config = project.jsonc(CONFIG)
      if (at(config, 'extends') === undefined) return []
      const patterns = list(at(config, 'ignorePatterns'))
      return [
        ...Object.entries(OWN_WITH_EXTENDS)
          .filter(([path, value]) => at(config, path) !== value)
          .map(([path, value]) => `${CONFIG}: ${path}: ${JSON.stringify(value)} — через extends не приезжает`),
        ...IGNORED.filter((pattern) => !patterns.includes(pattern)).map(
          (pattern) => `${CONFIG}: ignorePatterns без «${pattern}» — через extends не приезжает`,
        ),
      ]
    },
    'правил из выключенных категорий нет'() {
      const config = project.jsonc(CONFIG)
      return [config, ...list(at(config, 'overrides'))]
        .flatMap((section) => Object.keys(record(at(section, 'rules'))))
        .filter((rule) => NOISE.test(rule))
        .map((rule) => `${CONFIG}: ${rule} — его категория выключена целиком, уберите правило`)
    },
  }),
)

/**
 * One format for all projects. `bun fmt` silently ignores `extends`, so each project has its own file, checked
 * against the shared one: everything shared matches, while own `ignorePatterns` and `overrides` elements and
 * new keys come on top of it.
 */
export const formatConfigGuard = defineGuard('Настройки формата', (project) => ({
  'формат — общий'() {
    if (!project.exists(FORMAT)) return []
    const config = project.jsonc(FORMAT)
    const { ignorePatterns, overrides, ...shared } = format
    return [
      ...Object.entries(shared)
        .filter(([key, value]) => !isDeepStrictEqual(at(config, key), value))
        .map(([key, value]) => `${FORMAT}: ${key}: ${JSON.stringify(value)}`),
      ...Object.entries<readonly unknown[]>({ ignorePatterns, overrides }).flatMap(([key, items]) => {
        const own = list(at(config, key))
        return items
          .filter((item) => !own.some((other) => isDeepStrictEqual(other, item)))
          .map((item) => `${FORMAT}: ${key} без ${typeof item === 'string' ? `«${item}»` : JSON.stringify(item)}`)
      }),
    ]
  },
}))
