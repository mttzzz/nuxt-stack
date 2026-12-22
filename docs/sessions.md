# Сессии и устройства

Список сессий без токенов, отзыв по `id` и конец всех сессий человека — прямо по таблице `session` проекта (Better Auth с плагином `admin`).

```ts
// server/utils/sessions.ts
import { createSessions } from '@mttzzz/nuxt-stack/sessions'

export const sessions = createSessions({
  db,
  table: schema.sessions,
  /* Строки уже удалены. `sessions` — `{ id, token, userId }`: кадр вкладкам и закрытие сокетов. */
  onEnded: ({ userId, sessions }) => {
    for (const { id } of sessions) live.close(`session:${id}`, { code: 4401 })
  },
})

// server/api/profile/sessions.get.ts
export default defineAuthenticatedEventHandler((event) => sessions.list(event.context.user, event.context.session))

// server/utils/auth.ts — ручки Better Auth с токенами чужих устройств
import { CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH } from '@mttzzz/nuxt-stack/better-auth'

betterAuth({ disabledPaths: [...CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH] })
```

| Метод                         | Когда                            | Что кончает                                                         |
| ----------------------------- | -------------------------------- | ------------------------------------------------------------------- |
| `list(user, current)`         | экран сессий                     | — ; действующие строки без `token`, все колонки проекта и `current` |
| `revoke(user, id)`            | «Завершить»                      | одну свою; чужой `id` — 404                                         |
| `revokeOthers(user, current)` | «Выйти на других устройствах»    | всё из списка, кроме `current`                                      |
| `endUser(userId)`             | бан, удаление                    | свои сессии, входы «как он» и открытые им самим                     |
| `endImpersonated(userId)`     | роль **действительно** сменилась | только входы «как», открытые им                                     |
| `evictOldest(userId, keep)`   | потолок устройств                | самые старые свои сверх `keep`                                      |

- `current` — это `event.context.session` как есть. `onEnded` у `endUser` и `endImpersonated` зовётся и с пустым списком: каскад уже снёс строки или
  сменилась только роль, а сокет сидит в прежних каналах.
- Бан через `auth.api.banUser` кончает сессии человека, но не входы «как», открытые им под чужими именами: после него зовите `endUser`.
- `revoke` и `revokeOthers` своей сессии кончают **все** входы «как», открытые этим человеком, на всех устройствах: из какой сессии открыт вход,
  Better Auth не хранит — это знает только cookie браузера. `evictOldest` их не трогает, как и входы «как» под самим человеком.
- Под входом «как» `revoke` и `revokeOthers` действуют на сессии того, под кем вошли. Нельзя — проверьте `event.context.session.impersonatedBy` в ручке.
- Входы администратора «как пользователь» человеку не видны и им не отзываются; `showImpersonated: true` показывает их (`impersonatedBy` не пуст) и
  даёт отозвать.
- Пакет удаляет строки своим запросом, мимо `databaseHooks.session.delete` Better Auth. И наоборот: выход и ручки Better Auth не зовут `onEnded` — сокеты
  для них закрывает хук `databaseHooks.session.delete.after`. Открытой остаётся `/revoke-sessions`: токенов она не отдаёт.
- Бросил `onEnded` — ошибка дойдёт до вызвавшего, но строки уже удалены.
- **Cookie-кеш** (`session.cookieCache`): отозванная сессия читается из cookie до `maxAge` (по умолчанию 5 минут) — `get-session` и всё, что на нём,
  базу не спрашивают; читают её только чувствительные ручки самого Better Auth и `disableCookieCache`. Вкладка, получившая кадр отзыва, должна
  звать `signOut()`: он стирает cookie. Не готовы ждать — `cookieCache: { enabled: false }`.
- **`secondaryStorage`**: сессия оттуда живёт до своего срока (по умолчанию 7 дней), удаление строки её не кончает. С сессиями в нём `/sessions` не
  годится; счётчикам лимита хватает `rateLimit.customStorage`.
- `/revoke-other-sessions` закрыт отдельной константой: вкладки прежней сборки ещё зовут его, а клиент Better Auth отказ не бросает, и старый код на 404
  покажет успех. Добавляйте её выпуском позже того, в котором страница перешла на `revokeOthers`.
- Потолок держится из хука: `databaseHooks: { session: { create: { after: (s) => sessions.evictOldest(s.userId, 3) } } }`.

## Устройство по User-Agent — `/sessions/device`

```ts
import { describeDevice } from '@mttzzz/nuxt-stack/sessions/device'

describeDevice(row.userAgent, row.platformVersion) // { browser: 'Chrome 120', os: 'Windows 11', kind: 'desktop' }
```

Без зависимостей, на сервере и в браузере. Чего не узнал — `null`, `kind` — `desktop`, `mobile`, `tablet` или `unknown`; тексты и значки — ваши.

- Версии Windows, macOS и Android в самой строке заморожены. Без `platformVersion` будет `Windows`, `macOS`, `Android` без номера.
- `platformVersion` — заголовок `Sec-CH-UA-Platform-Version` запроса, создавшего сессию, как есть: сохраняйте его своей колонкой в
  `databaseHooks.session.create.before`. Chromium шлёт его после ответа с `Accept-CH` — этот заголовок ставит пакет, `Critical-CH` он не ставит.
