import { defineTelegramLink } from '@mttzzz/nuxt-stack/telegram/link'
import { eq, sql } from 'drizzle-orm'

import { db, users } from './utils/db'
import './utils/fake-bot'

export default defineTelegramLink({
  db,
  /* Empty in a lane; `BOT_TOKEN=''`: a portal without a bot. */
  bot: () => ({ token: process.env.BOT_TOKEN, name: '@my_portal_bot', site: process.env.BOT_SITE }),
  save: (tx, person, chat) => tx.update(users).set({ telegramId: chat }).where(eq(users.id, person)),
  words: { hello: (person) => `Готово, ${person}: сообщения портала придут сюда.` },
  async changed(person) {
    await db.execute(sql`insert into signals (person) values (${person})`)
  },
})
