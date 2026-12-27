import { setTimeout as sleep } from 'node:timers/promises'

import { defineAbility } from '@mttzzz/nuxt-stack/access'
import { createStorage, storageConfigFromEnv } from '@mttzzz/nuxt-stack/storage'
import { defineVoice } from '@mttzzz/nuxt-stack/voice/server'
import { inArray, sql } from 'drizzle-orm'

import { db, people } from './utils/db'

export default defineVoice({
  db,
  team: 'Команда портала',
  limit: 10,
  async people(ids) {
    await db.execute(sql`insert into asked (ids) values (${ids.join(',')})`)
    return db.select().from(people).where(inArray(people.id, ids))
  },
  answers: defineAbility((user) => user.permissions.includes('answer'), 'Отвечает команда'),
  announces: defineAbility((user) => user.permissions.includes('announce'), 'Объявляет администратор'),
  /* A portal may have to ask its database. */
  async audiences(user) {
    await db.execute(sql`select 1`)
    return user.permissions.includes('admin') ? ['admin'] : []
  },
  /* As in a portal whose other files are public; `NO_STORAGE`: a portal that has none. */
  storage: process.env.NO_STORAGE ? undefined : createStorage(() => storageConfigFromEnv(), { acl: 'public-read' }),
  async tell(tx, { person, title, text, path }) {
    await tx.execute(sql`insert into tells (person, title, text, path) values (${person}, ${title}, ${text}, ${path})`)
    /* Holds the claim open, so that another pod's tick meets it. */
    await sleep(Number(process.env.TELL_MS ?? 0))
  },
  async changed(ids) {
    await db.execute(sql`insert into signals (ids) values (${ids.join(',')})`)
  },
})
