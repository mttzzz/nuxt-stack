# Telegram

## Sending to one chat — `/telegram`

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
- An empty token or chat gives `skipped` and one log line per process. So does a server that is not deployed, whatever token it has
  ([below](#only-a-deployed-server-writes)).
- One deadline for the whole send, 10 seconds by default (`{ budgetMs }`). There is one retry, on a new connection, if the connection failed before the response;
  there is no retry after the deadline. If Telegram accepts the request and drops the connection without a response, it will get the message twice.
- A failure is an `info` line without the token or the message text; the package does not create a Sentry event: the caller knows whether the failure matters. If you need an event, call
  `logger.error` on `status: 'failed'`, otherwise nobody will find out about a revoked token.
- Other Bot API methods (buttons, `sendRichMessage`): `callBotApi(token, method, body, { budgetMs })` returns `result` and throws `BotApiError`
  with `status`, `description`, `retryAfter` and `code`. The error does not contain the token.

### Only a deployed server writes

A token in the environment is no permission, and neither is a production build: one started in a development copy or on a test stand
would write to real people. Everything described here asks for the sign only production has before it writes: Kubernetes, without the
marks of a lane and of a test stand. Production outside Kubernetes says it by `SENTRY_DISABLED=0`. Nothing switches this off.
A sender of your own (a mail service's API, another messenger) asks the same: `isDeployed()` from `@mttzzz/nuxt-stack/server/deployed`.

| Not deployed                                     | What happens                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `createTelegram().send`                          | `skipped`                                                                                                           |
| `send` of `/telegram/link`, the words of the bot | `none`, silence; the trial message is answered «Telegram здесь не настроен»                                         |
| `callBotApi`                                     | `BotApiError` with `code: 'NOT_DEPLOYED'`, before any request; methods that read (`get…`, except `getUpdates`) work |

One log line per process says so. In `bun test` a message goes to the function the test has put in place of `fetch` (`spyOn`, `vi.stubGlobal`, an
assignment); a test that has put none there is refused like any other process. A built server on a test stand has no such way: what it
would send is checked in unit tests, or with the server started as a deployed one (`SENTRY_DISABLED=0`) whose `fetch` leads to a fake.

## Connecting people — `/telegram/link`

A person presses «Подключить Telegram» in their profile, then «Старт» in the bot, and the portal's messages reach them. The server needs
`drizzle-orm`, the tab `@tanstack/vue-query`.

```ts
// nuxt.config.ts
export default defineNuxtConfig({ stack: { telegram: true } })
```

```ts
// server/telegram.ts — without it the build fails
import { defineTelegramLink, escapeHtml } from '@mttzzz/nuxt-stack/telegram/link'
import { eq } from 'drizzle-orm'
import { useRuntimeConfig } from 'nuxt/server'

export default defineTelegramLink({
  db, // drizzle over postgres.js or Bun.SQL
  // Read at every use. An empty token: no bot here, nothing is offered and nothing is sent.
  bot: () => {
    const config = useRuntimeConfig()
    return { token: config.telegramToken, name: 'my_portal_bot', site: 'https://example.com' }
  },
  // optional: the project's own column, in the same transaction; `null` disconnects.
  save: (tx, person, chat) => tx.update(users).set({ telegramId: chat }).where(eq(users.id, person)),
  // optional: the bot's words, in HTML; escape what comes from the database. `hello`, `connected`, `start`, `expired`, `goodbye`,
  // `stillHere`, `taken`, `nothing`, `trial`, `other`: who they are said to is in `TelegramWords`.
  words: { hello: async (person) => `Готово, ${escapeHtml(await nameOf(person))}: уведомления будут приходить сюда.` },
  // optional: the project's live signal, the person's row has changed.
  changed: (person) => emitInvalidate(person),
})
```

```ts
// scripts/migrate-prod.ts
import { telegramSchema } from '@mttzzz/nuxt-stack/telegram/link/migrate'

await migrate({ steps: [telegramSchema()] }) // appRole — when the pods do not run under the migrator's role
```

The sign-in is read by the project's session plugin (`defineSessionPlugin`). Nothing touches the database or Telegram at a build or a
start, except the webhook (below). `save` says when the person is gone: an answer that says no row was written (`count: 0`, an empty
`returning()`) connects nothing.

One chat may serve several logins of a portal; one login has one chat. A project whose column keeps a chat on one row only (a unique
index) is heard: «Старт» for a second login is answered in words (`words.taken`), its link is used up, and `link` refuses with 409.

### The tab

```ts
import { telegramLinkKey, useTelegramRow } from '@mttzzz/nuxt-stack/telegram/client'

const telegram = useTelegramRow({ label: 'Telegram', without: 'Сообщения будут приходить на почту' })
// a section of /profile: rows: telegram.value ? [telegram.value] : []
```

`useTelegramRow` gives the `TelegramRow` of `/profile`, `undefined` while it is read and where there is no bot. Its `last` says when a
message last reached the chat, in the person's zone. A live signal of the project invalidates `telegramLinkKey`. The state decides the
order of the tiles, so draw the board after it: `useAnswered(useTelegramRead(), devices)` (`useTelegramRead` is from the same place).

### The webhook

With `site` — the address people open the portal at, with its base path — a **deployed** server tells Telegram once at every start to send
the bot's updates to `<site>/api/telegram/link/webhook`, with a secret made of the token. It tells once it is ready: when
`/api/health/ready` (`/server/readiness`) first answers 200, or, in a server without that route, once it listens — so a rollout whose pods
never become ready leaves the webhook as it was. A lane, a test, a dev server and a build tell it nothing. A failure is tried again after
1, 10 and 60 seconds, then reported; a refused token is an error at most once an hour.

**The way back.** A rollout that was ready and is then rolled back leaves Telegram calling a route the former version may not have. A
version that sets its own webhook at its start restores it by itself; otherwise set it again, without the token in a command's arguments:

```sh
printf 'url = "https://api.telegram.org/bot%s/setWebhook"\ndata = "url=%s"\ndata = "secret_token=%s"\n' \
  "$TOKEN" https://example.com/api/telegram/webhook "$FORMER_SECRET" | curl -K -
```

The webhook hears `/start` of a link, `/stop` (every login of the chat is disconnected), the bot stopped and started again, and answers
a bare `/start` and any other message with one line. Only private chats. An update Telegram brings twice does nothing twice. A failure of
the database is a 500, so Telegram brings the update again; everything else is answered 200.

**A bot that already has a webhook of its own** (commands, buttons): leave `site` out, keep the project's webhook and hand each update over.

```ts
if (await telegram.handle(update)) return { ok: true } // ours: done
```

`true`: a `/start` with a link of this package (its payload starts with `link_`), a `/stop` or a stop of the bot in a connected chat.
Everything else is the project's. It throws when the database fails: answer 5xx. For the bot to be told of its stops, keep
`my_chat_member` in `allowed_updates`.

**A bot whose webhook belongs to another program** hands the private messages and `my_chat_member` over by a POST to
`/api/telegram/link/webhook` with the header `x-telegram-bot-api-secret-token: webhookSecret(token)`: `webhookSecret` of
`/telegram/link`, or by hand the hex of `hmac(sha256, key = token, 'nuxt-stack telegram webhook')`. These words do not change.

### For the project's own code

```ts
const telegram = … // the default export of server/telegram.ts

await telegram.send(person, html) // 'sent' | 'blocked' | 'none' | 'failed'
await telegram.send(persons, html) // { [person]: outcome }
await telegram.note(person, 'sent') // or 'blocked': of a message the project has sent by itself
await telegram.read(person) // { state: 'off' | 'on' | 'blocked', account?, deliveredAt? }
await telegram.link(person, chat, tx?) // a number typed by an administrator
await telegram.unlink(person, tx?) // answers the chat it was
await telegram.forget(person, tx?) // the person is deleted: `save` is not called
await telegram.move(from, to, tx?) // two logins are one person
```

- `send` never throws and never logs the token or the text. `none`: no chat, no bot here, or the server is not deployed. A chat shared by several of them gets one
  message. A short «too many requests» (up to 5 s) is waited out. A stopped bot is remembered and forgotten at the next delivery.
  Send after your transaction commits: inside one that has changed the link, the message goes to the former chat and what it told of the
  chat is not written down.
- A message with buttons or a file goes past `send`: tell `note` what became of it, or the row says «Ещё ни одно сообщение не дошло» for ever.
- `link` is not proven until a message reaches the chat: the row says «Ещё ни одно сообщение не дошло».
- `move`: of the two chats a working one beats a stopped one, then the one a message has reached, then the later.
- `changed` is called after writes the package commits itself; after a call with your `tx`, tell the tabs yourself once it commits.
- Your transaction may write the person's row before or after `link`, `unlink`, `move` or `forget`: a write of the package's own never
  waits for your row while it holds a link — after 300 ms it lets go and goes again (some three seconds in all, then it fails).

### What a person may do

|                        | own chat                                     | somebody else's                                                                    |
| ---------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| guest                  | —                                            | —                                                                                  |
| signed in              | see, connect, try (once in 30 s), disconnect | nothing: an administrator's screen is the project's, over `read`, `link`, `unlink` |
| in an «enter as» visit | see                                          | nothing                                                                            |

### Moving the chats a portal has already

```ts
// Every login, with `null` where there is no chat. Needs `save` writing that same column.
await migrate({ steps: [telegramSchema({ from: 'select id as person, telegram_id as chat from users' })] })
```

The chats are moved twice, each once:

1. The first run copies them, before the pods of the new version start; what is no chat number is left out.
2. The pods of before go on writing only the column until the rollout ends: connections and disconnections of those minutes are taken from
   the column by the first run of the step **after a pod of the new version has been ready**. That is the next rollout; to have it at
   once, run the migrator again when this one has finished. From then on `from` does nothing, and may stay or go.

Without `save` for that column, the second pass would bring disconnected chats back. The `@username` and whether the bot is stopped are
learnt again at the next message. Point the bot's webhook at the package (`site`), or hand the updates over; links of the former kind, if
pressed late, are answered «Ссылка уже не действует».
