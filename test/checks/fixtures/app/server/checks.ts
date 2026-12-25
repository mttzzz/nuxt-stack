import type { Checks } from '@mttzzz/nuxt-stack/checks'
import { sql } from 'drizzle-orm'

export default {
  'orders.empty': { says: 'заказ без позиций', find: sql`select id, email from checks_orders where lines = 0` },
  /* A database error quotes the column value. */
  'orders.email': { says: 'почта — не число', find: sql`select id from checks_orders where email::int > 0` },
  /* Empty, but the test can hold up a run on it. */
  gate: { says: 'ворота', find: sql`select id from checks_gate` },
} satisfies Checks
