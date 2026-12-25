import type { Checks } from '@mttzzz/nuxt-stack/checks'
import { sql } from 'drizzle-orm'

const find = sql`select id from checks_orders where lines = 0`

export default {
  'orders.empty': { says: 'заказ без позиций', find, except: { '3': 'пробный', '9': 'строки давно нет' } },
  'orders.broken': { says: 'опечатка', find: sql`select id from no_such_table` },
  'orders.fine': { says: 'позиций меньше нуля', find: sql`select id from checks_orders where lines < 0` },
} satisfies Checks
