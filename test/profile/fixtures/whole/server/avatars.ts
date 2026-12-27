import { defineAvatars } from '@mttzzz/nuxt-stack/avatars'
import { eq } from 'drizzle-orm'

import { db, schema } from './utils/db'

export default defineAvatars({
  db,
  save: (tx, owner, image) => tx.update(schema.user).set({ image }).where(eq(schema.user.id, owner)),
})
