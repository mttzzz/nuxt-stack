# Sending to Telegram

```ts
// server/utils/telegram.ts
import { createTelegram } from '@mttzzz/nuxt-stack/telegram'
import { useRuntimeConfig } from 'nuxt/server'

export const telegram = createTelegram(() => {
  const config = useRuntimeConfig()
  return { token: config.telegramToken, chatId: config.telegramChatId }
})
```

- `send(html)` does not throw and returns `{ status: 'sent' | 'skipped' }` or `{ status: 'failed', reason }`. Pass every interpolated value through `telegram.escape` yourself.
  Anything longer than 4096 characters is truncated, tags and `&amp;` stay intact. Link preview is off.
- An empty token or chat gives `skipped` and one log line per process: this is how the lane and the test stand stay silent.
- One deadline for the whole send, 10 seconds by default (`{ budgetMs }`). There is one retry, on a new connection, if the connection failed before the response;
  there is no retry after the deadline. If Telegram accepts the request and drops the connection without a response, it will get the message twice.
- A failure is an `info` line without the token or the message text; the package does not create a Sentry event: the caller knows whether the failure matters. If you need an event, call
  `logger.error` on `status: 'failed'`, otherwise nobody will find out about a revoked token.
- Other Bot API methods (buttons, `sendRichMessage`): `callBotApi(token, method, body, { budgetMs })` returns `result` and throws `BotApiError`
  with `status`, `description`, `retryAfter` and `code`. The error does not contain the token.
