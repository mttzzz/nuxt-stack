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
import { isDsn } from './runtime/utils/dsn.ts'
import type { SentryOptions } from './types.ts'

const TUNNEL_PATH = '/api/sentry-tunnel'

/* If the file is missing, the build fails here, not in CI with an obscure ENOENT. */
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

/** Server and browser errors go to Sentry. Production build only: in dev there is neither SDK nor tunnel, loggers write to the console. */
export function setupSentry(options: SentryOptions, nuxt: Nuxt): void {
  /* `nuxt prepare` also runs on dependency install, before project files exist; the module adds nothing to project types. */
  // oxlint-disable-next-line no-underscore-dangle -- Nuxt has no other indicator
  if (nuxt.options._prepare) return

  for (const key of ['dsn', 'org', 'project'] as const) {
    if (!options[key]) throw new Error(`[nuxt-stack] не задан \`stack.sentry.${key}\``)
  }
  const { dsn, org, project } = options
  /* Fails the build instead of silently losing production events. */
  if (!isDsn(dsn)) throw new Error('[nuxt-stack] stack.sentry.dsn: это не DSN Sentry')
  const { client = {} } = options
  const disabledRoutes =
    client === false ? [] : (client.disabledRoutes ?? []).map((pattern) => routePatternSource(pattern))
  const errorFilter = options.errorReportFilter && resolveErrorFilter(options.errorReportFilter, nuxt)
  const release = process.env.SENTRY_RELEASE?.trim() || undefined
  if (client !== false) {
    /* The build passes without it, and the tab would silently be left without Sentry. */
    if (!isInstalled('@sentry/vue')) {
      throw new Error(
        '[nuxt-stack] ошибкам браузера нужен `@sentry/vue`: поставьте его или задайте `stack.sentry.client: false`',
      )
    }
    nuxt.options.runtimeConfig.public.sentry = { dsn, release, tunnelEndpoint: TUNNEL_PATH }
  }
  if (nuxt.options.dev) return

  const resolver = createResolver(import.meta.url)

  /* A module, not runtimeConfig: regexes would not survive there. No imports at all: the entry that runs before the app uses it too. */
  const config = {
    dsn,
    release,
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
      /* Without OpenTelemetry, importing it would break the build. */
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
  /* Nobody has tracing, and nobody reads prod debug output: without the flags, both's code would ship in the page's first file. */
  nuxt.options.vite.define = { __SENTRY_TRACING__: false, __SENTRY_DEBUG__: false, ...nuxt.options.vite.define }
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
  /* A preload hint in the markup would download the SDK on every page, including one where Sentry is silent. */
  nuxt.hook('build:manifest', (manifest) => {
    for (const file of Object.values(manifest)) {
      if (file.src?.endsWith('sentry/runtime/sdk.client.ts')) file.prefetch = false
    }
  })

  /* Before the deploy guard scripts, whose events it listens to: the order of adding is the order in the markup. */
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
