# Отправка в Telegram

```ts
// server/utils/telegram.ts
import { createTelegram } from '@mttzzz/nuxt-stack/telegram'
import { useRuntimeConfig } from 'nuxt/server'

export const telegram = createTelegram(() => {
  const config = useRuntimeConfig()
  return { token: config.telegramToken, chatId: config.telegramChatId }
})
```

- `send(html)` не бросает и отвечает `{ status: 'sent' | 'skipped' }` или `{ status: 'failed', reason }`. Подстановки — через `telegram.escape`.
  Длиннее 4096 знаков — обрезается, теги и `&amp;` остаются целыми. Превью ссылок выключено.
- Пустой токен или чат — `skipped` и одна строка в лог на процесс: так молчат дорожка и стенд.
- Один срок на всю отправку, по умолчанию 10 секунд (`{ budgetMs }`). Повтор один и на новом соединении — если соединение отказало раньше ответа;
  после срока повтора нет. Telegram, принявший запрос и оборвавший соединение без ответа, получит сообщение дважды.
- Отказ — строка `info` без токена и текста сообщения, событие Sentry пакет не заводит: важно ли оно, знает тот, кто зовёт. Нужно событие —
  `logger.error` по `status: 'failed'`, иначе об отозванном токене никто не узнает.
- Другие методы Bot API (кнопки, `sendRichMessage`) — `callBotApi(token, method, body, { budgetMs })`: отдаёт `result`, бросает `BotApiError`
  с `status`, `description`, `retryAfter` и `code`. Токена в ошибке нет.
