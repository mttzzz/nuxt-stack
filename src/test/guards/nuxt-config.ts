import { stringMatchesSomePattern } from '@sentry/core'

import { buildIgnoreErrors } from '../../sentry/ignore-errors.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'

/* Русские тексты и всё остальное: без файла набора браузер нарисует эти буквы чужим шрифтом. */
const FONT_SUBSETS = ['cyrillic', 'latin']

function fontFamilyProblems(project: Checkout, family: unknown): string[] {
  const title = `nuxt.config.ts: шрифт ${textAt(family, 'name')}`
  const name = textAt(family, 'providerOptions.npm.package')
  if (name === '') return [`${title}: нет providerOptions.npm.package`]

  const version = project.dependencies()[name]
  const css = `node_modules/${name}/${textAt(family, 'providerOptions.npm.file') || 'index.css'}`
  if (version === undefined || !project.exists(css)) return [`${title}: пакет ${name} не объявлен или не установлен`]

  const problems: string[] = []
  /* Другая сборка шрифта сдвигает пиксели эталонных снимков. */
  if (!/^\d+\.\d+\.\d+$/u.test(version)) problems.push(`package.json: ${name} ${version} — нужна точная версия`)
  const text = project.text(css)
  for (const subset of FONT_SUBSETS) {
    const file = new RegExp(String.raw`url\(\./(?<file>[^)]*-${subset}-[^)]*)\)`, 'u').exec(text)?.groups?.file
    if (file === undefined || !project.exists(`node_modules/${name}/${file}`)) {
      problems.push(`${css}: нет файла для набора ${subset}`)
    }
  }
  /* Начертание, которого в файле нет, @nuxt/fonts молча пропустит, и текст останется на запасном шрифте. */
  for (const [option, property] of [
    ['weights', 'font-weight'],
    ['styles', 'font-style'],
  ] as const) {
    const missing = list(at(family, option)).filter((value) => !text.includes(`${property}: ${String(value)};`))
    problems.push(...missing.map((value) => `${title}: ${option} «${String(value)}» — такого ${property} в ${css} нет`))
  }
  return problems
}

/**
 * Шрифты приезжают со сборкой. @nuxt/fonts по умолчанию ищет каждое семейство у Google и роняет `nuxt build`, когда тот недоступен, а
 * таблица стилей Google в `app.head` задерживает первую отрисовку.
 */
export const selfHostedFontsGuard = defineGuard('Шрифты', (project) => ({
  async 'сборка и страница не ходят за шрифтами в сеть'() {
    const config = await project.nuxtConfig()
    const problems = /fonts\.(?:googleapis|gstatic)\.com/u.test(JSON.stringify(record(at(config, 'app.head'))))
      ? ['nuxt.config.ts: app.head ссылается на Google Fonts — шрифт уже отдаёт @nuxt/fonts']
      : []
    const isLocal = at(config, 'fonts.provider') === 'npm' && at(config, 'fonts.npm.remote') === false
    if (at(config, 'ui.fonts') !== false && !isLocal) {
      problems.push(
        "nuxt.config.ts: fonts: { provider: 'npm', npm: { remote: false } } — или ui: { fonts: false }, если шрифты системные",
      )
    }
    return problems
  },
  async 'файлы семейств установлены'() {
    const config = await project.nuxtConfig()
    if (at(config, 'ui.fonts') === false) return []
    return list(at(config, 'fonts.families')).flatMap((family) => fontFamilyProblems(project, family))
  },
}))

/** Пакет стоит и на порталах, и на витринах: виден ли сайт поисковикам, говорит проект, а не умолчание. */
export const searchGuard = defineGuard('Поисковики', (project) => ({
  async 'проект сказал, виден ли он в поиске'() {
    return at(await project.nuxtConfig(), 'stack.search') === undefined
      ? [
          'nuxt.config.ts: нет stack.search — false закрывает сайт от поисковиков, список путей открывает только их, true открывает всё',
        ]
      : []
  },
}))

const REAL_ERRORS: readonly (readonly [type: string, value: string])[] = [
  ['TypeError', "Cannot read properties of undefined (reading 'id')"],
  ['FetchError', '[GET] "/api/items": 500 Internal Server Error'],
  ['FetchError', '[GET] "/api/items": <no response> signal timed out'],
  ['ReferenceError', 'items is not defined'],
]

/* К тексту браузера SDK сам дописывает хост запроса, и шаблон с `$` на конце такое событие пропускает. `$fetch` заворачивает тот же обрыв
   в свою ошибку. */
const NETWORK_ERRORS = ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'].flatMap(
  (text): [type: string, value: string][] => [
    ['TypeError', text],
    ['TypeError', `${text} (example.com)`],
    ['FetchError', `[GET] "/api/items": <no response> ${text}`],
  ],
)

/* Как в фильтре SDK: шаблон сверяется и со значением исключения, и с `Тип: значение`. */
function isDropped(patterns: (string | RegExp)[], type: string, value: string): boolean {
  return [value, `${type}: ${value}`].some((text) => stringMatchesSomePattern(text, patterns))
}

/** Список шума Sentry в `stack.sentry`: слишком широкий шаблон прячет настоящие поломки. */
export const sentryIgnoreGuard = defineGuard('Шум в Sentry', (project) => {
  async function readOptions(): Promise<{ additional: (string | RegExp)[]; ignoreNetworkErrors: boolean } | undefined> {
    const sentry = at(await project.nuxtConfig(), 'stack.sentry')
    if (sentry === undefined) throw new Error('nuxt.config.ts: нет stack.sentry')
    if (sentry === false) return undefined
    return {
      additional: list(at(sentry, 'additionalIgnorePatterns')).map((pattern) =>
        pattern instanceof RegExp ? pattern : String(pattern),
      ),
      ignoreNetworkErrors: at(sentry, 'ignoreNetworkErrors') === true,
    }
  }
  return {
    async 'настоящие ошибки доходят'() {
      const options = await readOptions()
      if (options === undefined) return []
      const patterns = buildIgnoreErrors(options.ignoreNetworkErrors, options.additional)
      return REAL_ERRORS.filter(([type, value]) => isDropped(patterns, type, value)).map(
        ([type, value]) => `nuxt.config.ts: stack.sentry.additionalIgnorePatterns глушит «${type}: ${value}»`,
      )
    },
    async 'сетевые сбои глушит ignoreNetworkErrors, а не свои шаблоны'() {
      const { additional = [] } = (await readOptions()) ?? {}
      return NETWORK_ERRORS.some(([type, value]) => isDropped(additional, type, value))
        ? [
            'nuxt.config.ts: сетевые сбои в additionalIgnorePatterns — замените на stack.sentry.ignoreNetworkErrors: true',
          ]
        : []
    },
  }
})

/** Пути всех ключей с этим именем, в том числе под `$production` и `$development`. */
function keyPaths(value: unknown, key: string, parent = ''): string[] {
  return Object.entries(record(value)).flatMap(([name, child]) => {
    const path = `${parent}${name}`
    return name === key ? [path] : keyPaths(child, key, `${path}.`)
  })
}

/**
 * Очередь и расписания — только pg-boss. Cron Nitro идёт в каждом поде, в dev и в тестах, а задача в Bull без своего воркера осталась бы в
 * Redis навсегда.
 */
export const pgBossOnlyGuard = defineGuard('Очередь и расписания', (project) => ({
  'Bull не установлен'() {
    return ['bull', 'bullmq', '@types/bull']
      .filter((name) => name in project.dependencies())
      .map((name) => `package.json: ${name} — задачи ставит pg-boss`)
  },
  async 'cron и задачи Nitro выключены'() {
    const config = await project.nuxtConfig()
    const paths = [
      ...keyPaths(config, 'scheduledTasks'),
      ...keyPaths(config, 'tasks').filter((path) => path.endsWith('experimental.tasks')),
    ]
    const problems = paths.map((path) => `nuxt.config.ts: ${path} — расписания ведёт pg-boss`)
    if (project.exists('server/tasks')) problems.push('server/tasks: задачи Nitro — перенесите в потребителей pg-boss')
    return problems
  },
}))
