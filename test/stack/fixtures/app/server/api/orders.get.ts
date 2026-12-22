import { defineHandler } from 'nitro'
import { useRuntimeConfig } from 'nuxt/server'

import { sql } from '../db'

export default defineHandler(async () => ({
  orders: await sql`select title from orders`,
  apiToken: useRuntimeConfig().apiToken,
}))
