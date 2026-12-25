import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { createStorage, storageConfigFromEnv } from '@mttzzz/nuxt-stack/storage'
import { createUploads } from '@mttzzz/nuxt-stack/uploads'
import { fileRule } from '@mttzzz/nuxt-stack/uploads/rules'
import { drizzle } from 'drizzle-orm/postgres-js'
import { readBody } from 'nuxt/server'

const uploads = createUploads({
  db: drizzle.mock(),
  storage: createStorage(() => storageConfigFromEnv(), { acl: 'private' }),
  purposes: { contract: { rule: fileRule({ maxMb: 1, formats: ['PDF'] }), folder: (dealId) => `deals/${dealId}` } },
})

/* The event under the access wrapper fits as is, and the result of `prepare` reaches `save` with its own type. */
export default defineAuthenticatedEventHandler(async (event) => {
  const body: { keys: string[]; title: string } = await readBody(event)
  const save = () => Promise.resolve('записано')
  /* There is exactly one key — so `save` always has a file. */
  const one: { keys: [string] } = await readBody(event)
  await uploads.write(event, 'contract', { target: '7', body: one, save: async (_tx, [file]) => file.key })
  // @ts-expect-error -- it is not stated whose file this is
  await uploads.write(event, 'contract', { body, save })
  // @ts-expect-error -- there is no such target
  await uploads.write(event, 'contact', { target: '7', body, save })
  // @ts-expect-error -- there is no person: the event is not under the wrapper
  await uploads.write({ req: event.req, res: event.res }, 'contract', { target: '7', body, save })
  return uploads.write(event, 'contract', {
    target: '7',
    body,
    prepare: async (files) => files.length,
    save: async (_tx, files, count) => ({ count: count.toFixed(), names: files.map(({ name }) => name) }),
  })
})
