import { at, list, record } from './checkout.ts'
import { defineGuard } from './guard.ts'

const CONFIG = '.oxlintrc.json'

const REQUIRED: Readonly<Record<string, unknown>> = {
  'categories.correctness': 'error',
  'categories.suspicious': 'error',
  'categories.perf': 'error',
  /* Стилем владеет `bun fmt`. */
  'categories.pedantic': 'off',
  'categories.style': 'off',
  'options.denyWarnings': true,
  'options.typeAware': true,
  'options.reportUnusedDisableDirectives': 'error',
}

/* Правила выключенных категорий: их возвращают по одному, и конфиг снова становится своим у каждого проекта. */
const NOISE =
  /(?:^|\/)(?:no-magic-numbers|sort-keys|id-length|no-ternary|no-null|strict-boolean-expressions|prefer-readonly-parameter-types|no-explicit-any)$/u

/** Линт у всех проектов держится на категориях, а не на своём списке правил. */
export const lintConfigGuard = defineGuard('Настройки линта', (project) => ({
  'категории и строгость — общие'() {
    const config = project.jsonc(CONFIG)
    return Object.entries(REQUIRED)
      .filter(([path, value]) => at(config, path) !== value)
      .map(([path, value]) => `${CONFIG}: ${path}: ${JSON.stringify(value)}`)
  },
  'правил из выключенных категорий нет'() {
    const config = project.jsonc(CONFIG)
    return [config, ...list(at(config, 'overrides'))]
      .flatMap((section) => Object.keys(record(at(section, 'rules'))))
      .filter((rule) => NOISE.test(rule))
      .map((rule) => `${CONFIG}: ${rule} — его категория выключена целиком, уберите правило`)
  },
}))
