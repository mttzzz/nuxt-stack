/* The fixture of the rows, built as a portal builds it and served. */
import { join } from 'node:path'

import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

export interface RowsStand {
  origin: string
  stop: () => Promise<void>
}

export async function startRowsStand(): Promise<RowsStand> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/rows'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  const server = spawnServer(dir, {})
  return {
    origin: await listeningUrl(server),
    async stop() {
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}
