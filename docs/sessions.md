# Сессии и устройства

Список сессий без токенов, отзыв по `id` и конец всех сессий человека — прямо по таблице `session` проекта (Better Auth).

Колонка `impersonatedBy` нужна только с плагином `admin`: нет её в таблице — нет и входов «как», остальное работает так же. С плагином ключ колонки
обязан называться именно так, иначе входы «как» пакет не увидит.

```ts
// server/utils/sessions.ts
import { createSessions } from '@mttzzz/nuxt-stack/sessions'

import { pods } from './live-pods.ts' // мост между подами, docs/live.md

export const sessions = createSessions({
  db,
  table: schema.sessions,
  /* Строки уже удалены, `sessions` — `{ id, token, userId }`. Код 4000: клиент вернётся через 0,5–1 с, и апгрейд отозванную сессию не
     пустит. Не 4401: на нём клиент сразу перечитывает сессию, и ответ, удаляющий cookie, может стереть новую, которую ставит тот же запрос
     (вход с потолком устройств, смена пароля, «вернуться из входа как»). Канал `user:` — после `banUser` и удаления список пуст. */
  onEnded: async ({ userId, sessions }) => {
    await Promise.all(sessions.map(({ id }) => pods.close(`session:${id}`, { code: 4000 })))
    await pods.close(`user:${userId}`, { code: 4000 })
  },
})

// server/api/profile/sessions.get.ts
export default defineAuthenticatedEventHandler((event) => sessions.list(event.context.user, event.context.session))

// server/api/profile/sessions/[id].delete.ts
import { getRouterParam } from 'nuxt/server'

export default defineAuthenticatedEventHandler((event) =>
  sessions.revoke(event.context.user, event.context.session, getRouterParam(event, 'id') ?? ''),
)

// server/utils/auth.ts — снаружи только вход и названное: ручки Better Auth отдают токены чужих устройств и гасят их мимо ваших правил
import { portal } from '@mttzzz/nuxt-stack/better-auth'

betterAuth({
  plugins: [portal({ open: ['/admin/impersonate-user', '/admin/stop-impersonating'] }), admin(…), emailOTP(…)],
  databaseHooks: {
    /* Бан из любой ручки. Здесь, а не после `banUser`: тот к ответу уже стёр строки, и `onEnded` не назвал бы сессии. */
    user: {
      update: {
        after: async (user) => {
          if (user.banned === true) await sessions.endUser(user.id)
        },
      },
    },
    /* Выход, бан и ручки самого Better Auth удаляют строки без `onEnded`: их сокеты закрывает этот хук. */
    session: {
      delete: {
        after: async ({ id }) => {
          await pods.close(`session:${id}`, { code: 4000 })
        },
      },
    },
  },
})
```

| Метод                         | Когда                                | Что кончает                                                         |
| ----------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `list(user, current)`         | экран сессий                         | — ; действующие строки без `token`, все колонки проекта и `current` |
| `revoke(user, current, id)`   | «Завершить»                          | одну свою; чужой `id` — 404                                         |
| `revokeOthers(user, current)` | «Выйти на других устройствах»        | всё из списка, кроме `current`                                      |
| `endUser(userId)`             | бан, удаление                        | свои сессии, входы «как он» и открытые им самим                     |
| `endImpersonated(userId)`     | у новой роли нет права на вход «как» | только входы «как», открытые им                                     |
| `evictOldest(userId, keep)`   | потолок устройств                    | самые старые свои сверх `keep`                                      |

- `current` — это `event.context.session` как есть. `revoke` и `revokeOthers` сверяют её строку с базой: уже завершённая сессия, которую обёртка
  прочла из cookie-кеша, получает 401, как у ручек самого Better Auth.
- `endImpersonated` зовите после **каждой** записи роли, у которой нет права на вход «как», а не только когда роль сменилась: сорвался он — второй
  запрос роль уже не меняет, и вход жил бы до своего срока. Каналы сокета зависят от роли — после любой её записи закройте `user:<userId>`.
- `onEnded` у `endUser` и `endImpersonated` зовётся и с пустым списком: каскад уже снёс строки или
  сменилась только роль, а сокет сидит в прежних каналах. Поэтому канал `user:<userId>` закрывайте всегда, а не только по списку.
- `live.close` действует только на своём поде: без моста (`createLiveBridge`, [docs/live.md](live.md)) сокет на соседнем остаётся открытым и
  получает кадры дальше. Под один — зовите `live.close` напрямую.
- `auth.api.banUser` сам кончает сессии человека, но не входы «как», открытые им под чужими именами. `endUser` в хуке `user.update.after` закрывает и
  их, и `/admin/update-user`; после удаления человека зовите его сами.
- `revoke` и `revokeOthers` своей сессии кончают **все** входы «как», открытые этим человеком, на всех устройствах: из какой сессии открыт вход,
  Better Auth не хранит — это знает только cookie браузера. `evictOldest` их не трогает, как и входы «как» под самим человеком.
- **Под входом «как» личное человека только читается:** `revoke` и `revokeOthers` отвечают 403. Ручкам имени и фото первой строкой нужна
  `assertOwnVisit(event.context.session)` из `/sessions`, а кнопки под чужим входом погасите.
- Входы администратора «как пользователь» человеку не видны и им не отзываются; `showImpersonated: true` показывает их (`impersonatedBy` не пуст) и
  даёт отозвать.
- Пакет удаляет строки своим запросом, мимо `databaseHooks.session.delete` Better Auth, и наоборот: выход и ручки Better Auth не зовут `onEnded`.
  Поэтому нужны оба: и `onEnded`, и хук.
- Бросил `onEnded` — ошибка дойдёт до вызвавшего, но строки уже удалены.
- **Cookie-кеш** (`session.cookieCache`): отозванная сессия читается из cookie до `maxAge` (по умолчанию 5 минут) — `get-session` и всё, что на нём,
  базу не спрашивают; читают её только чувствительные ручки самого Better Auth и `disableCookieCache`. Вкладка, получившая кадр отзыва, должна
  звать `signOut()`: он стирает cookie. Не готовы ждать — `cookieCache: { enabled: false }`.
- **Cookie-кеш и сокет**: апгрейд по кешу пускает и отозванную сессию, а открытый сокет её больше не перечитывает — он живёт без срока. С
  включённым кешем `authorize` обязан проверить строку сессии в базе:

  ```ts
  authorize: async ({ user, session }) => {
    const [row] = await db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, session.id))
    return row !== undefined && { channels: ['all', `user:${user.id}`, `session:${session.id}`] }
  }
  ```

  Роль и права в кеше тоже прежние: каналы, зависящие от них, выбирайте по базе.

- **`secondaryStorage`**: сессия оттуда живёт до своего срока (по умолчанию 7 дней), удаление строки её не кончает. С сессиями в нём `/sessions` не
  годится; счётчикам лимита хватает `rateLimit.customStorage`.
- `/revoke-other-sessions` ещё зовут вкладки прежней сборки, а клиент Better Auth отказ не бросает, и старый код на 404 покажет успех. Если страница
  переходит на `revokeOthers` этим же выпуском, на один выпуск назовите ручку в `open` — константа `REVOKE_OTHER_SESSIONS_PATH`. Есть вход «как» — не
  откладывайте: из него она гасит устройства человека мимо `assertOwnVisit`.
- Без [`portal()`](sign-in.md#что-отвечает-снаружи--portal) ручки закрывает список: `disabledPaths: [...CLOSED_AUTH_PATHS, REVOKE_OTHER_SESSIONS_PATH]`. В
  `CLOSED_AUTH_PATHS` — токены чужих устройств, `/update-user` и весь `/admin/*`, кроме входа «как» и выхода из него; ручку новой версии он не закроет.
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
