import { listRead } from '@mttzzz/nuxt-stack/lists'
import { defineLiveRead } from '@mttzzz/nuxt-stack/realtime/read'

import { claims, db } from '../utils/db'

export default defineLiveRead({
  db,
  access: 'signed-in',
  scope: () => 'group/team' as const,
  ...listRead<typeof db>()({
    id: claims.id,
    sort: { id: { column: claims.id } },
    defaultSort: { sortBy: 'id', sortOrder: 'desc' },
    scope: () => 'all',
    async fetch({ db: tx, columns, where, countWhere, orderBy, take, skip, withTotal }) {
      const rows = await tx
        .select({ ...columns, id: claims.id, title: claims.title })
        .from(claims)
        .where(where())
        .orderBy(...orderBy)
        .limit(take)
        .offset(skip)
      return { rows, totalItems: withTotal ? await tx.$count(claims, countWhere()) : undefined }
    },
  }),
})
