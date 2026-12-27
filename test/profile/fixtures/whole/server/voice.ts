import { defineAbility } from '@mttzzz/nuxt-stack/access'
import { createStorage, storageConfigFromEnv } from '@mttzzz/nuxt-stack/storage'
import { defineVoice } from '@mttzzz/nuxt-stack/voice/server'
import { inArray } from 'drizzle-orm'

import { db, schema } from './utils/db'

export default defineVoice({
  db,
  team: 'Команда портала',
  people: (ids) =>
    db
      .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
      .from(schema.user)
      .where(inArray(schema.user.id, ids)),
  answers: defineAbility((user) => user.permissions.includes('answer'), 'Отвечает команда'),
  storage: createStorage(() => storageConfigFromEnv(), { acl: 'private' }),
})
