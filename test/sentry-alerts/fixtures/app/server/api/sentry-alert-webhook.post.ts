import { defineSentryAlertHandler } from '@mttzzz/nuxt-stack/sentry/alerts'
import { createTelegram } from '@mttzzz/nuxt-stack/telegram'

const telegram = createTelegram(() => ({
  token: process.env.TELEGRAM_TOKEN,
  chatId: process.env.TELEGRAM_CHAT_ID,
}))

export default defineSentryAlertHandler(() => ({
  secret: process.env.WEBHOOK_SECRET,
  title: 'my-app',
  send: telegram.send,
}))
