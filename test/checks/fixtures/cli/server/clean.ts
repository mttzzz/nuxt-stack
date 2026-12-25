import type { Checks } from '@mttzzz/nuxt-stack/checks'
import { sql } from 'drizzle-orm'

export default {
  'orders.fine': { says: 'позиций меньше нуля', find: sql`select id from checks_orders where lines < 0` },
} satisfies Checks
