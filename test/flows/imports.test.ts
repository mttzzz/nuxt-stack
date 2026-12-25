import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* A project without pg-boss and a script without Nuxt install only `drizzle-orm`. And the projects' unit tests
   replace `/logger` with just `createLogger`: taking anything else from there means crashing them on import. */
test('`/flows` и его шаг мигратора просят только drizzle-orm, а у логгера — один createLogger', async () => {
  const requested = new Set<string>()
  await Bun.build({
    entrypoints: ['index.ts', 'migrate.ts'].map((file) => join(import.meta.dir, '../../src/flows', file)),
    target: 'bun',
    plugins: [
      {
        name: 'requested',
        setup(build) {
          build.onLoad({ filter: /\/sentry\/runtime\/logger\.ts$/u }, () => ({
            contents: 'export const createLogger = () => console',
            loader: 'ts',
          }))
          build.onResolve({ filter: /^[^./]/u }, ({ path }) => {
            requested.add(path)
            return { path, external: true }
          })
        },
      },
    ],
  })

  expect([...requested]).toEqual(['drizzle-orm'])
})
