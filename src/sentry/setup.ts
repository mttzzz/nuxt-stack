import { existsSync } from 'node:fs'

import {
  addNitroPlugin,
  addPlugin,
  addServerHandler,
  addServerTemplate,
  addTemplate,
  createResolver,
  resolveAlias,
} from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import packageJson from '../../package.json' with { type: 'json' }
import { addInlineScript } from '../inline-scripts/setup.ts'
import { isInstalled } from '../installed.ts'
import { serializeBuildLiteral } from './build/build-literal.ts'
import { buildEarlyBeaconScript } from './build/early-beacon.ts'
import { routePatternSource } from './build/route-patterns.ts'
import { addEarlyEntry } from './build/server-build.ts'
import { setupSourcemaps } from './build/sourcemaps.ts'
import { buildIgnoreErrors } from './ignore-errors.ts'
import { tunnelIngestUrlOf } from './runtime/utils/tunnel-ingest-url.ts'
import type { SentryOptions } from './types.ts'

const TUNNEL_PATH = '/api/sentry-tunnel'

/* Файла нет — сборка падает здесь, а не в CI на невнятном ENOENT. */
function resolveErrorFilter(path: string, nuxt: Nuxt): string {
  const file = resolveAlias(path, nuxt.options.alias)
  const found = [file, `${file}.ts`].find((candidate) => existsSync(candidate))
  if (found === undefined) {
    throw new Error(
      `[nuxt-stack] stack.sentry.errorReportFilter: файла ${path} нет. От корня проекта путь пишут с \`~~/\``,
    )
  }
  return found
}

/** Ошибки сервера и браузера — в Sentry. Только в прод-сборке: в dev нет ни SDK, ни туннеля, логгеры пишут в консоль. */
export function setupSentry(options: SentryOptions, nuxt: Nuxt): void {
  /* `nuxt prepare` идёт и при установке зависимостей, когда файлов проекта ещё нет, а типам проекта модуль ничего не добавляет. */
  // oxlint-disable-next-line no-underscore-dangle -- другого признака у Nuxt нет
  if (nuxt.options._prepare) return

  for (const key of ['dsn', 'org', 'project'] as const) {
    if (!options[key]) throw new Error(`[nuxt-stack] не задан \`stack.sentry.${key}\``)
  }
  const { dsn, org, project } = options
  const tunnelIngestUrl = tunnelIngestUrlOf(dsn)
  const { client = {} } = options
  const disabledRoutes =
    client === false ? [] : (client.disabledRoutes ?? []).map((pattern) => routePatternSource(pattern))
  const errorFilter = options.errorReportFilter && resolveErrorFilter(options.errorReportFilter, nuxt)
  const release = process.env.SENTRY_RELEASE?.trim() || undefined
  if (client !== false) {
    /* Сборка без него проходит, и вкладка молча осталась бы без Sentry. */
    if (!isInstalled('@sentry/vue')) {
      throw new Error(
        '[nuxt-stack] ошибкам браузера нужен `@sentry/vue`: поставьте его или задайте `stack.sentry.client: false`',
      )
    }
    nuxt.options.runtimeConfig.public.sentry = { dsn, release, tunnelEndpoint: TUNNEL_PATH }
  }
  if (nuxt.options.dev) return

  const resolver = createResolver(import.meta.url)

  /* Модуль, а не runtimeConfig: в нём не выжили бы регулярки. Без единого импорта: его берёт и вход, который исполняется раньше приложения. */
  const config = {
    dsn,
    release,
    tunnelIngestUrl,
    ignoreErrors: buildIgnoreErrors(options.ignoreNetworkErrors ?? false, options.additionalIgnorePatterns ?? []),
  }
  const { dst } = addTemplate({
    filename: 'nuxt-stack/sentry-config.mjs',
    write: true,
    getContents: () =>
      Object.entries(config)
        .map(([name, value]) => `export const ${name} = ${serializeBuildLiteral(value)}\n`)
        .join(''),
  })
  nuxt.options.alias['#nuxt-stack/sentry/config'] = dst
  addServerTemplate({
    filename: '#nuxt-stack/sentry/error-filter',
    getContents: () =>
      errorFilter ? `export { default } from ${JSON.stringify(errorFilter)}` : 'export default () => true',
  })
  addServerTemplate({
    filename: '#nuxt-stack/sentry/trace-link',
    getContents: () =>
      /* Без OpenTelemetry его импорт уронил бы сборку. */
      isInstalled('@opentelemetry/api')
        ? `export { traceLinkIntegration } from ${JSON.stringify(resolver.resolve('./runtime/utils/trace-link.ts'))}`
        : 'export const traceLinkIntegration = undefined',
  })

  addEarlyEntry(nuxt, 'instrument.server', resolver.resolve('./runtime/server/instrument.ts'))
  addNitroPlugin({ nitro3: resolver.resolve('./runtime/server/plugin.ts') })
  addServerHandler({ middleware: true, handler: { nitro3: resolver.resolve('./runtime/server/user.ts') } })
  setupSourcemaps(nuxt, { org, project, release })
  if (client === false) return

  addServerHandler({
    route: TUNNEL_PATH,
    method: 'post',
    handler: { nuxt: resolver.resolve('./runtime/server/tunnel.ts') },
  })
  /* Трассировки нет ни у кого, а отладочную печать в проде никто не читает: без флагов код обеих ехал бы в первый файл страницы. */
  nuxt.options.vite.define = { __SENTRY_TRACING__: false, __SENTRY_DEBUG__: false, ...nuxt.options.vite.define }
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  /* Подсказка предзагрузки в разметке скачивала бы SDK на каждой странице, и на той, где Sentry молчит. */
  nuxt.hook('build:manifest', (manifest) => {
    for (const file of Object.values(manifest)) {
      if (file.src?.endsWith('sentry/runtime/sdk.client.ts')) file.prefetch = false
    }
  })

  /* Раньше скриптов deploy guard, чьи события он слушает: порядок добавления — порядок в разметке. */
  addInlineScript(
    {
      name: 'sentry-early-beacon',
      code: buildEarlyBeaconScript({
        dsn,
        release,
        tunnelEndpoint: TUNNEL_PATH,
        disabledRoutes,
        version: packageJson.version,
      }),
      position: 'head',
    },
    nuxt,
  )
}
