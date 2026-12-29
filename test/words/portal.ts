import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

export interface Portal {
  dir: string
  origin: string
  stop: () => Promise<void>
}

/** The fixture built with these languages, `''`: without the module, and its server. */
export async function startPortal(languages: string, env: Record<string, string> = {}): Promise<Portal> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/app'),
    project: [
      '@iconify-json',
      '@internationalized',
      '@nuxt',
      '@nuxtjs',
      '@tanstack',
      'drizzle-orm',
      'tailwindcss',
      'zod',
    ],
  })
  await buildFixture(dir, { FIXTURE_LANGUAGES: languages, ...env })
  const server = spawnServer(dir, {})
  return {
    dir,
    origin: await listeningUrl(server),
    async stop() {
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}
