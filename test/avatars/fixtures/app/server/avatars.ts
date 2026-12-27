import { defineAvatars } from '@mttzzz/nuxt-stack/avatars'
import { eq, sql } from 'drizzle-orm'

import { db, people, salons } from './utils/db'

export default defineAvatars({
  db,
  save: (tx, owner, image) =>
    owner.startsWith('salon:')
      ? tx
          .update(salons)
          .set({ image })
          .where(eq(salons.id, owner.slice(6)))
      : tx.update(people).set({ image }).where(eq(people.id, owner)),
  /* May ask the database, as a portal's rights do. */
  async mayEdit(user) {
    await db.execute(sql`select 1`)
    return user.permissions.includes('admin')
  },
  isPublic: (owner) => owner.startsWith('salon:'),
  async changed(owner) {
    await db.execute(sql`insert into signals (owner) values (${owner})`)
  },
})
