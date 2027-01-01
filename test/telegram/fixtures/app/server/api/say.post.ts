import { BotApiError, callBotApi, createTelegram } from '@mttzzz/nuxt-stack/telegram'
import { defineHandler, getQuery } from 'nitro/h3'

import telegram from '../telegram'

const token = process.env.BOT_TOKEN ?? ''
const chat = createTelegram(() => ({ token, chatId: 1 }))

const ask = (method: string): Promise<string> =>
  callBotApi(token, method, {}, { budgetMs: 5_000 }).then(
    () => 'done',
    (error: unknown) => (error instanceof BotApiError ? `${String(error.code)} ${error.message}` : 'another error'),
  )

/* Every way a project writes, one after another. */
export default defineHandler(async (event) => ({
  chat: await chat.send('words'),
  person: await telegram.send(String(getQuery(event).person), 'words'),
  direct: await ask('sendPhoto'),
  updates: await ask('getUpdates'),
  read: await ask('getMe'),
}))
