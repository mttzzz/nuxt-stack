import type { Checks } from '@mttzzz/nuxt-stack/checks'
import { sql } from 'drizzle-orm'

export default {
  'orders.empty': { says: 'заказ без позиций', find: sql`select id, email from checks_orders where lines = 0` },
  /* Отказ базы цитирует значение колонки. */
  'orders.email': { says: 'почта — не число', find: sql`select id from checks_orders where email::int > 0` },
  /* Пусто, но тест умеет задержать на нём прогон. */
  gate: { says: 'ворота', find: sql`select id from checks_gate` },
} satisfies Checks
