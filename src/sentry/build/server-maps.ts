import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { SentryVitePluginOptions } from '@sentry/vite-plugin'
import type { Nitro } from 'nitro/types'
import type { Nuxt } from 'nuxt/schema'

type BuildPlugin = Nitro['options']['buildPlugins'][number]

interface OutputFile {
  code?: string
  source?: string | Uint8Array
}

/* The package is a dependency of `@sentry/vite-plugin`, not ours: with an isolated node_modules layout it is visible only from there. */
async function sentryPlugin(options: SentryVitePluginOptions): Promise<BuildPlugin> {
  const plugin = createRequire(import.meta.url).resolve('@sentry/vite-plugin')
  const { href } = pathToFileURL(createRequire(plugin).resolve('@sentry/bundler-plugins/rollup'))
  const module: { sentryRollupPlugin: (options: SentryVitePluginOptions) => BuildPlugin } = await import(href)
  return module.sentryRollupPlugin(options)
}

/* The maps are taken out before the bundler writes: they are never in `.output`, whatever becomes of the build and the upload. */
function keepMaps(dir: string): BuildPlugin {
  return {
    name: 'nuxt-stack:server-maps',
    generateBundle: {
      order: 'post',
      async handler(_options: unknown, bundle: Record<string, OutputFile>) {
        const files = Object.entries(bundle).flatMap(([name, { source }]) => {
          const chunk = name.replace(/\.map$/u, '')
          const code = bundle[chunk]?.code
          if (chunk === name || source === undefined || code === undefined) return []
          delete bundle[name]
          return [
            { name, body: source },
            { name: chunk, body: code },
          ]
        })
        await Promise.all(
          files.map(async ({ name, body }) => {
            await mkdir(dirname(join(dir, name)), { recursive: true })
            await writeFile(join(dir, name), body)
          }),
        )
      },
    },
  }
}

/**
 * Source maps of the server. With `keepIn` the chunks and their maps are put there for the uploader, without it the
 * Sentry plugin uploads them inside the build and removes them itself.
 */
export function addServerMaps(nuxt: Nuxt, options: SentryVitePluginOptions, keepIn?: string): void {
  nuxt.options.sourcemap.server = true
  nuxt.hook('nitro:init', async (nitro) => {
    /* A new array: the prerenderer is built from the config, and it does not need this. */
    nitro.options.buildPlugins = [
      ...nitro.options.buildPlugins,
      await sentryPlugin(options),
      keepIn !== undefined && keepMaps(keepIn),
    ]
    /* Otherwise Nitro takes out of the maps the text of the sources and all packages, this one too. */
    nitro.options.experimental.sourcemapMinify = false
    nitro.hooks.hook('build:config', (_nitro, { rolldown }) => {
      /* The chunks must not name maps that are not beside them. Nitro itself knows only `true`. */
      if (rolldown) rolldown.output = { ...rolldown.output, sourcemap: 'hidden' }
    })
    nitro.hooks.hook('prerender:config', (config) => {
      config.sourcemap = false
    })
  })
}
