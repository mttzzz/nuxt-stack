import { defineTelegramLink } from '@mttzzz/nuxt-stack/telegram/link'

import { db } from './utils/db'
import './utils/fake-bot'

export default defineTelegramLink({
  db,
  /* Without `site`: a test server tells Telegram nothing about its webhook. */
  bot: () => ({ token: process.env.BOT_TOKEN, name: 'my_portal_bot' }),
})
