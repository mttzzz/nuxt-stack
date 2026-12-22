# Telegram и алерты Sentry

```ts
// server/utils/telegram.ts
import { createTelegram } from '@mttzzz/nuxt-stack/telegram'
import { useRuntimeConfig } from 'nuxt/server'

export const telegram = createTelegram(() => {
  const config = useRuntimeConfig()
  return { token: config.telegramToken, chatId: config.telegramChatId }
})

// server/api/sentry-alert-webhook.post.ts
import { defineSentryAlertHandler } from '@mttzzz/nuxt-stack/sentry/alerts'
import { useRuntimeConfig } from 'nuxt/server'

import { telegram } from '../utils/telegram.ts'

export default defineSentryAlertHandler(() => ({
  secret: useRuntimeConfig().sentryWebhookSecret,
  title: 'my-app',
  send: telegram.send,
}))
```

- `send(html)` не бросает и отвечает `{ status: 'sent' | 'skipped' }` или `{ status: 'failed', reason }`. Подстановки — через `telegram.escape`.
  Длиннее 4096 знаков — обрезается, теги и `&amp;` остаются целыми. Превью ссылок выключено.
- Пустой токен или чат — `skipped` и одна строка в лог на процесс: так молчат дорожка и стенд.
- Один срок на всю отправку, по умолчанию 10 секунд (`{ budgetMs }`). Повтор один и на новом соединении — если соединение отказало раньше ответа;
  после срока повтора нет. Telegram, принявший запрос и оборвавший соединение без ответа, получит сообщение дважды.
- Отказ — строка `info` без токена и текста сообщения, событие Sentry пакет не заводит. Нужно событие — `logger.error` у места вызова, но
  не внутри `send` вебхука: вышел бы круг «Telegram лежит → алерт → Telegram».
- Другие методы Bot API (кнопки, `sendRichMessage`) — `callBotApi(token, method, body, { budgetMs })`: отдаёт `result`, бросает `BotApiError`
  с `status`, `description`, `retryAfter` и `code`. Токена в ошибке нет.
- Ручке алертов нужен Client Secret интеграции Sentry. Sentry она отвечает сразу, а `send` идёт следом; выключение пода ждёт его в пределах
  `requestsTimeoutMs`, поэтому `budgetMs` больше не делайте.
- Отказы тихие, без событий: нет секрета — 503, нет или чужая подпись — 401, тело больше 1 МиБ — 413, пустое — 400. Подпись и длина проверяются до
  чтения тела.
- Сообщение уходит на `event_alert` (сработало правило алерта) и на `issue` с `created` или `unresolved` (новая поломка и вернувшаяся).
  Закрытие, архив и назначение — `{ ok: true, skipped: 'issue.<action>' }`, другие виды событий — `{ ok: true, skipped }`.
- Модуль ручку не добавляет и адресата не выбирает: `send` — ваш. Свой транспорт (кому можно писать из дорожки) передайте им.
- Ручка открыта гостю: назовите её там, где проект перечисляет такие ручки.
- Middleware на `nuxt/server` подменяет запрос так, что `waitUntil` бросает. Ручка ответит и отправит, но выключение пода отправку не дождётся:
  пишите middleware на `defineMiddleware` из `nitro`.
