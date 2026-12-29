import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'
import { defineTables, watch } from '@mttzzz/nuxt-stack/realtime/changes'

import type { Topics } from '../shared/topics'
import { claims, db } from './utils/db'

export default defineRealtime<Topics>({
  db,
  tables: defineTables({ claims: watch(claims, ['id'], () => ['group/team']) }),
  circles: () => ['group/team'],
})
