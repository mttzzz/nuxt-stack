import { readFileSync } from 'node:fs'

import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'

const CONTRACT = 'lanes/lane.toml'
const RUNNER = 'lanes/runner.Dockerfile'
const RESET = 'lanes/db-reset.sql'
const REFERENCE = 'node_modules/@mttzzz/nuxt-stack/src/test/guards/lane-reset.sql'
const READINESS = '/api/health/ready'
/* git — установке пакетов с GitHub, chromium — системные библиотеки браузера Playwright. */
const RUNNER_PACKAGES = ['git', 'chromium']
/* Бинари с shebang на node: без `--bun` ушли бы в Node, а в дорожке и в проде его нет. Путь к файлу с тем же словом — не вызов. */
const NODE_BINARY = /(?<![\w./-])(?<name>nuxt|drizzle-kit|playwright)(?![\w./-])/gu

const devCommand = (project: Checkout): string => list(at(project.toml(CONTRACT), 'dev.cmd')).join(' ')
const laneEnv = (project: Checkout): Record<string, unknown> => record(at(project.toml(CONTRACT), 'env'))

const BOT_TOKEN = /(?<![\w$])NUXT_TELEGRAM_\w*TOKEN(?![\w$])/gu

/* Переменные, которыми Nuxt переопределяет ключи `runtimeConfig`: `telegram.botToken` → `NUXT_TELEGRAM_BOT_TOKEN`. */
function envNames(config: unknown, prefix = 'NUXT'): string[] {
  return Object.entries(record(config)).flatMap(([key, value]) => {
    const name = `${prefix}_${key.replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, '_').toUpperCase()}`
    return envNames(value, name).concat(name)
  })
}

/* Токены ботов, которые может прочитать приложение. Одного `.env.test` мало: дорожка получает секреты и без строки в нём. */
async function botTokens(project: Checkout): Promise<string[]> {
  const declared = envNames(at(await project.nuxtConfig(), 'runtimeConfig')).join('\n')
  const texts = [
    project.exists('.env.test') ? project.text('.env.test') : '',
    declared,
    ...project.files('{nuxt.config.ts,server/**/*.ts}').map((file) => project.source(file).code),
  ]
  return [...new Set(texts.flatMap((text) => text.match(BOT_TOKEN) ?? []))]
}

export interface LaneContractOptions {
  /** Системные пакеты, которых ждут тесты проекта: `['ffmpeg']`. */
  packages?: readonly string[]
  /** Токены ботов, оставленные дорожке намеренно: имя переменной и чем защищены настоящие люди. */
  telegram?: Exceptions
}

/** Контракт дорожки: поды тем же Bun, что и прод, без Node — иначе скрипт молча работает не тем рантаймом. */
export const laneContractGuard = defineGuard(
  'Контракт дорожки',
  (project, { packages = [], telegram = {} }: LaneContractOptions = {}) => ({
    'поды на своём образе, зависимости ставит Bun'() {
      const contract = project.toml(CONTRACT)
      const problems: string[] = []
      if (at(contract, 'image.ref') !== `build:${RUNNER}`) problems.push(`${CONTRACT}: [image] ref = "build:${RUNNER}"`)
      if (at(contract, 'install.cmd') !== 'bun install' || at(contract, 'install.marker') !== 'node_modules') {
        problems.push(`${CONTRACT}: [install] cmd = "bun install", marker = "node_modules"`)
      }
      return problems
    },
    'в раннере нет Node, а пакеты для тестов есть'() {
      const runner = project.text(RUNNER)
      const problems = [...RUNNER_PACKAGES, ...packages]
        .filter((name) => !new RegExp(String.raw`(?:^|\s)${name}(?:\s|$)`, 'mu').test(runner))
        .map((name) => `${RUNNER}: не ставит ${name}`)
      if (/nodejs\.org|NODE_VERSION/u.test(runner)) problems.push(`${RUNNER}: ставит Node`)
      /* Пакеты Debian тянут node и шим `node → bun` сами. */
      if (!runner.includes('rm -f /usr/local/bin/node /usr/bin/node')) {
        problems.push(`${RUNNER}: нет rm -f /usr/local/bin/node /usr/bin/node после установки пакетов`)
      }
      return problems
    },
    'dev-сервер идёт под Bun и отдаёт настоящую готовность'() {
      const problems: string[] = []
      if (!/\bbun --bun node_modules\/\.bin\/nuxt dev\b/u.test(devCommand(project))) {
        problems.push(`${CONTRACT}: [dev] cmd должен запускать bun --bun node_modules/.bin/nuxt dev`)
      }
      if (textAt(project.toml(CONTRACT), 'dev.health') !== READINESS)
        problems.push(`${CONTRACT}: [dev] health = "${READINESS}"`)
      if (!project.exists(`server${READINESS}.get.ts`)) problems.push(`server${READINESS}.get.ts: ручки пробы нет`)
      return problems
    },
    'режим задач не задан всей дорожке'() {
      /* [env] видят и тесты: потребители и расписания включились бы в тестовом сервере. Dev-процессу их задаёт его команда. */
      return ['NUXT_WORKERS', 'NUXT_JOBS_SCHEDULE']
        .filter((key) => key in laneEnv(project))
        .map((key) => `${CONTRACT}: ${key} в [env] включит задачи и в тестах — перенесите в команду [dev]`)
    },
    async 'дорожка не пишет в Telegram'() {
      const live = (await botTokens(project)).filter((key) => laneEnv(project)[key] !== '')
      return [
        ...live
          .filter((key) => !(key in telegram))
          .map((key) => `${CONTRACT}: ${key} = "" в [env], иначе dev-сервер напишет настоящим людям`),
        ...staleExceptions(telegram, live),
      ]
    },
    'скрипты зовут nuxt, drizzle-kit и playwright через bun --bun'() {
      return Object.entries(record(at(project.json('package.json'), 'scripts'))).flatMap(([name, script]) => {
        const text = String(script)
        const calls = [...text.matchAll(NODE_BINARY)].filter(
          ({ index }) => !text.slice(0, index).endsWith('bun --bun '),
        )
        return calls.map((call) => `package.json: ${name} зовёт ${call[0]} без bun --bun`)
      })
    },
  }),
)

/* SQL без комментариев и пробелов, вне строк — строчными: ключевые слова пишут и так и так. */
function normalizeSql(sql: string): string {
  return sql.replaceAll(
    /(?<literal>'(?:[^']|'')*')|--[^\n]*|\/\*[\s\S]*?\*\/|\s+|(?<code>[^'\s/-]+|[/-])/gu,
    (_, literal: string | undefined, code: string | undefined) => literal ?? code?.toLowerCase() ?? '',
  )
}

/**
 * Копия прода в дорожке не выполняет его задачи. Снапшот несёт живые задачи и расписания pg-boss, а в них письма настоящим людям:
 * сброс дорожки гасит их раньше, чем поднимется воркер.
 */
export const laneResetGuard = defineGuard('Сброс дорожки', (project) => ({
  'сброс гасит задачи и расписания pg-boss'() {
    if (!('pg-boss' in project.dependencies()) || !project.exists(CONTRACT)) return []
    if (!project.exists(RESET))
      return [`${RESET}: нет — копия прода несёт живые задачи, заведите файл с блоками из ${REFERENCE}`]
    const reset = normalizeSql(project.text(RESET))
    const reference = readFileSync(new URL('./lane-reset.sql', import.meta.url), 'utf8')
    return [...reference.matchAll(/^do \$\$[\s\S]*?^\$\$;/gmu)]
      .filter(([block]) => !reset.includes(normalizeSql(block)))
      .map(([block]) => {
        const table = /to_regclass\('(?<table>[\w.]+)'\)/u.exec(block)?.groups?.table
        return `${RESET}: нет эталонного блока про ${table} из ${REFERENCE} — допишите его, свои блоки не убирайте: задачи, погашенные в pg-boss, поставят снова по строкам проекта, и есть то, что чистит только он`
      })
  },
}))

export interface LaneBucketsOptions {
  /** Бакет прода: в файлах дорожки его быть не должно. */
  prod: string
  /** Бакет дорожек и dev-серверов: о нём не знает выкатка. */
  dev: string
  /** Свой домен CDN бакета прода, если он есть. */
  cdn?: string
}

/* Имя целиком: `my-app` внутри `my-app-dev` — другой бакет, а адрес с ним внутри (`my-app.example.com`) — тот же. */
function mentions(text: string, bucket: string): boolean {
  return new RegExp(String.raw`(?<![\w-])${bucket.replaceAll('.', String.raw`\.`)}(?![\w-])`, 'u').test(text)
}

const DEV_CORS = 'lanes/spaces/dev-bucket-cors.xml'
const DEV_LIFECYCLE = 'lanes/spaces/dev-bucket-lifecycle.xml'

/** Прод и дорожка ходят в разные бакеты: с общим удаление вложения в копии прода стирает настоящий файл. */
export const laneBucketsGuard = defineGuard(
  'Бакеты прода и дорожки',
  (project, { prod, dev, cdn }: LaneBucketsOptions) => {
    const withoutComments = (file: string): string =>
      project
        .text(file)
        .replaceAll(/^\s*#.*$/gmu, '')
        .replaceAll(/<!--[\s\S]*?-->/gu, '')

    return {
      'выкатка не знает бакета дорожек'() {
        if (prod === dev) return ['buckets: prod и dev — один и тот же бакет']
        return project
          .files('{deploy,.github/workflows}/**/*')
          .filter((file) => mentions(withoutComments(file), dev))
          .map((file) => `${file}: назван бакет дорожек ${dev}`)
      },
      'дорожка не знает бакета прода'() {
        const files = project.files('lanes/**/*')
        if (files.length === 0) return ['lanes/: файлов нет — проверять нечего']
        return files
          .filter((file) => {
            const text = withoutComments(file)
            return mentions(text, prod) || (cdn !== undefined && text.includes(cdn))
          })
          .map((file) => `${file}: назван бакет прода ${prod} — это разрешение ходить туда из дорожки`)
      },
      'dev-сервер стартует через сторожа бакета'() {
        const script = /^sh -c bun (?<script>\S+\.ts) NUXT_DO_SPACES_BUCKET && /u.exec(devCommand(project))?.groups
          ?.script
        if (script === undefined) {
          return [`${CONTRACT}: [dev] cmd должен начинаться сторожем: bun <скрипт> NUXT_DO_SPACES_BUCKET && …`]
        }
        return project.exists(script) ? [] : [`${script}: сторожа, которого зовёт ${CONTRACT}, нет`]
      },
      'бакет дорожек пускает браузер дорожки и чистит себя сам'() {
        const cors = project.text(DEV_CORS)
        const lifecycle = project.text(DEV_LIFECYCLE)
        const required = [
          ...['PUT', 'GET', 'HEAD'].map((method) => `<AllowedMethod>${method}</AllowedMethod>`),
          /* Их закрепляет подпись загрузки. */
          ...['content-type', 'x-amz-acl'].map((header) => `<AllowedHeader>${header}</AllowedHeader>`),
        ].filter((tag) => !cors.includes(tag))
        /* У каждой дорожки свой адрес, поэтому источник — по маске. */
        const origins = ['http', 'https']
          .filter((scheme) => !cors.includes(`<AllowedOrigin>${scheme}://*.`))
          .map((scheme) => `<AllowedOrigin>${scheme}://*.<домен дорожек></AllowedOrigin>`)
        const problems = [...required, ...origins].map((tag) => `${DEV_CORS}: нет ${tag}`)
        if (!/<Expiration>\s*<Days>\d+<\/Days>/u.test(lifecycle))
          problems.push(`${DEV_LIFECYCLE}: нет срока жизни файлов`)
        if (!lifecycle.includes('<AbortIncompleteMultipartUpload>')) {
          problems.push(`${DEV_LIFECYCLE}: недогруженные части не удаляются`)
        }
        return problems
      },
    }
  },
)
