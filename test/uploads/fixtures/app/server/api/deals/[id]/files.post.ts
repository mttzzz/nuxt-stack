import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { sql } from 'drizzle-orm'
import { getRouterParam, readBody } from 'nuxt/server'

import { uploads } from '../../../utils/uploads'

export default defineAuthenticatedEventHandler(async (event) => {
  const deal = getRouterParam(event, 'id')!
  const body = (await readBody<{ keys: string[]; title: string; delayMs?: number }>(event))!
  return uploads.write(event, 'deal', {
    target: deal,
    body,
    async save(tx, files) {
      await tx.execute(sql`select pg_sleep(${(body.delayMs ?? 0) / 1000})`)
      for (const { key, name, type, size } of files) {
        await tx.execute(sql`
          insert into files (deal, key, name, type, size, title)
          values (${deal}, ${key}, ${name}, ${type}, ${size}, ${body.title})`)
      }
      return files.map(({ name, size }) => `${name}:${size}`)
    },
  })
})
