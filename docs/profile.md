# One page of a person — `/profile`

A portal describes in data what it knows of a person and what can be changed; the package draws it. A new setting is one more row, a new
subject one more section: no page is laid out again. What is not described is absent, never greyed out.

The person stands large on top, the chat with the team beside, the sections are tiles as high as their content, level at the end. A tile opens
where it stands, growing over its neighbours (a drawer on a phone). The tab needs `@nuxt/ui`; the chat also `@tanstack/vue-query` and
`stack.voice`.

## Turning it on

```ts
// nuxt.config.ts — `avatars` for the person's picture, `voice` for the chat tile
export default defineNuxtConfig({ stack: { profile: true, avatars: true, voice: { news: 'changelog' } } })
```

Tailwind keeps one stylesheet, so the classes of the page weigh on every first screen, the sign-in included: about 1.7 KB (brotli) for
`profile`, 2.4 KB with `voice`, and some 3.6 KB of script for the lines of `<VoiceMenu>`. A test of the first screen will ask to accept that once.

## A page

```vue
<script setup lang="ts">
import ProfileBoard from '@mttzzz/nuxt-stack/profile/board'
import type { ProfilePerson, ProfileSection } from '@mttzzz/nuxt-stack/profile/types'
import { useQuery } from '@tanstack/vue-query'

/* TanStack keeps what it has when a read fails. `useFetch` does not: its `refresh()` never rejects and empties `data`, so one lost
   answer would blank the page. */
const request = useRequestFetch() // on the server it carries the visitor's cookie
const { data: me, refetch, suspense } = useQuery({ queryKey: ['me'], queryFn: () => request('/api/me') })
await suspense()

/* A write ends after the portal has read its data again: the board shows the new value. */
async function save(body: Record<string, unknown>) {
  await $fetch('/api/me', { method: 'PATCH', body })
  await refetch()
}

const person = computed<ProfilePerson>(() => ({
  name: me.value!.name,
  email: me.value!.email,
  image: me.value!.image,
  hasPhotoEdit: true,
  /* The rest of the page (the menu, the header) learns of the new picture here. */
  onPhoto: () => refetch(),
  words: ['Administrator'],
  naming: { fields: [{ id: 'name', label: 'Имя', value: me.value!.name }], save: ({ name }) => save({ name }) },
  facts: [
    {
      id: 'phone',
      kind: 'text',
      label: 'Телефон',
      type: 'tel',
      value: me.value!.phone,
      empty: 'Не указан',
      save: (phone) => save({ phone }),
    },
  ],
}))

const sections = computed<ProfileSection[]>(() => [
  {
    id: 'notify',
    title: 'Уведомления',
    icon: 'i-lucide-bell',
    rows: [
      {
        id: 'reports',
        kind: 'switch',
        label: 'Отчёты на почту',
        quick: true,
        on: me.value!.hasReports,
        save: (hasReports) => save({ hasReports }),
      },
      { id: 'journal', kind: 'link', label: 'Что мы присылали', to: '/notices' },
    ],
  },
])
</script>

<template>
  <ProfileBoard
    v-if="me"
    :person="person"
    :sections="sections"
    chat
    :exit="() => signOut()"
  />
</template>
```

The query client is the portal's plugin ([errors.md](errors.md)); where pages are rendered on the server it is `app/plugins/query.ts`, not
`query.client.ts`, or the server finds no `queryClient`. A portal without TanStack keeps the data itself and assigns what `$fetch` answers, which
throws when a read fails and leaves what was there; `refresh` then stands wherever `refetch` does:

```ts
const request = useRequestFetch()
const me = shallowRef(await request('/api/me'))
async function refresh() {
  me.value = await request('/api/me')
}
```

`<ProfileBoard>` is content only and measures **its own box**, so a portal puts it into a page, a slideover or a window. Give it the
padding of a page: values reach 6 px past the left edge of their column. Fewer columns where the box is narrow; one column, two tiles in a
row, under 640 px. A portal with a thing or two does not spread over three columns.

| Prop                          | What it is                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `person`                      | `ProfilePerson`: the head                                                                                                               |
| `sections`                    | `ProfileSection[]`: the tiles                                                                                                           |
| `accounts`, `v-model:account` | more than one account: the sections `ofAccount` carry a switch, and the portal gives the figures of the chosen one                      |
| `chat`                        | the last lines of the conversation of [`/voice`](voice.md); a press anywhere opens the panel. The page needs `<VoiceMenu>` in its shell |
| `exit`                        | «Выйти»; leave it out on an «enter as» visit                                                                                            |

Props are reactive: a write's promise must end after the portal has refreshed them.

## The head

`name` is the heading; `naming` makes it editable (one field or two, `save` gets them by id), `nameLocked` says why it cannot be. `words`
stand under the name, `facts` under them — text, choice and link rows, changed where they stand. `hasPhotoEdit` (with `stack.avatars`)
puts the camera button on the picture, «Загрузить фото» without one.

## A section and its rows

A section has `id`, `title`, `icon`, `rows`, and may have `hint`, `ofAccount`, `summary` (a figure with `unit`, `caption`, a share as
`progress`, a small chart as `bars`, a `quote`), `isLoading` (a skeleton while there is nothing to show yet; what is there stays, at the same
height), `failure` (words and «Повторить») and `onOpen` (called at each opening: what is dear is asked for then). A section whose rows are
all empty chips is absent. Row `id`s are unique in the whole profile: they stand in the address.

A list read by a query of its own may be refused or fail. Draw the board all the same, or a page whose only section is the devices stays
blank, and let `readStateOf` from `/query` say what the section is at (the example is in «Devices»). **Not `isPending`, `isError` and
`failureCount` put together by hand:** between two attempts of a read there is neither a first wait nor an error, a section that says nothing
is absent, and the one that is open closes under the person's eyes.

| Row        | In the opened section                                | What the tile may show                                              |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| `text`     | a value, a field in its place; with `confirm` a code | the value; an empty `needed` one asks for attention, typed there    |
| `switch`   | a switch; `locked` says why it cannot be             | the switch itself when `quick`; «Включено 1 из 2» when nothing else |
| `choice`   | a list to pick from                                  | the chosen words                                                    |
| `link`     | a row that leads to a page                           | a button when `quick`; `count` is a number on the tile              |
| `action`   | a button, asked first if it cannot be taken back     | a button that opens the section at it, when `quick`                 |
| `list`     | things with a button each                            | plates of them and the one that matters, «3 устройства»             |
| `telegram` | the connection, a check, «Отключить»                 | the line to the messenger; not connected or stopped asks            |
| `password` | a new password                                       | dots                                                                |
| `chips`    | chips, each with a cross                             | the first three                                                     |
| `own`      | the slot `#row-<id>`                                 | the slot with `isTile`, when `isPicture` or `quick`                 |

```vue
<ProfileBoard :person="person" :sections="sections">
  <template #row-card="{ isTile }">
    <BuyerCard :compact="isTile" />
  </template>
</ProfileBoard>
```

`quick` rows (two at most) stand on the tile itself. The order of the tiles: the section with `isMain` (what people come for: money, say), then what
asks for attention, rich summaries (with `progress` or `bars`) and the rest, those with more rows first; the first of them, if it is the
main one, asks or sums up richly, is large. On a phone the chat stands after the first, and after a request that follows the main one.

Places are found when the page opens and when its width or its set of sections changes, never while the person works: a cured request does
not move its tile. So draw the board once everything whose rows decide the order is read (the state of Telegram, the devices, a balance): what comes later grows in the
place it was given.

`useAnswered` from `/query` says when that is, and never takes it back: `const isKnown = useAnswered(devices, telegram)`, then
`<ProfileBoard v-if="isKnown">`. **Not by `isPending`:** a read that has failed is `pending` again at each new attempt, so in an outage the
board would go every half a minute, with what the person is typing on it.

The columns always end on one line. The room this gives goes to what can fill it: the chat shows more of the conversation, a tile adds
lines from its section (other things of its list by name, chips that did not fit, values of rows that are not on it), so give rows and
items a `value` or a `detail` worth reading. How the tiles stand, in two columns or in three, is chosen so that the least stays empty. A
picture you draw yourself (`own`) is as high as what it says. When data come later the columns share the room anew: a tile may move then.

## Addresses

The address keeps the open section and row: `?section=notify&row=telegram` opens the section, scrolls to the row and lights it, so a link
in a letter leads to the setting itself. Opening by a press is a step of the history; Back, Escape, the cross and a press outside close
the section and the focus returns to its tile. A link to a section that is not there opens nothing, and a section that goes away while open
is closed.

A fact of the head has no section: `?row=phone` alone brings it into sight and lights it. When it is empty and `needed`, its field opens
too, so a form that cannot go on without a phone leads the person straight to typing it.

## Writes and failures

A row changes by itself: one row, one write, at once; there is no common «Сохранить». A write is a function of the row that returns a promise,
and **the portal refreshes its data inside it**, so that the new value is there when the promise ends.

- While it runs, its control waits. A button spins and ignores a second press. A switch and a choice move at once and keep the last wish: one
  write is in flight at a time, and when it ends the last wanted value is written, unless it is the one just written.
- A failure is said in words beside the control, what was typed stays, a switch or a choice goes back to what the portal has. The words are
  those of `/errors`: your server's Russian ones (`createAppError` and friends) as they are, a plain `new Error('…')` too. **A client that
  answers `{ error }` instead of throwing (Better Auth's does) must be thrown from**, or the failure passes for a success.
- Success needs no message: the value is lit.
- A failure that comes after its control is gone (the section or window was closed, another account chosen) is said in a notice, so the
  page needs `<UApp>`.
- A value changed by the portal while a person is typing it does not overwrite the field.
- In an «enter as» visit nothing but links can be pressed; the controls of an `own` row are switched off with `<fieldset disabled>`.

## Devices

`devicesRow` makes the row of devices from what `createSessions().list` answers (`/sessions`, [sessions.md](sessions.md)): words for each
device and for when it was last used, the current one first. Equal ones (the same browser, system and kind) are one line, «Chrome на Windows ·
20 входов», whose «Выйти» ends them all, one after another; an administrator's «sign in as» (`showImpersonated`) never shares a line with the
person's own. A portal without the endpoints adds these:

```ts
// server/api/profile/sessions.get.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { sessions } from '../../utils/sessions'

export default defineAuthenticatedEventHandler((event) => sessions.list(event.context.user, event.context.session))

// server/api/profile/sessions.delete.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { sessions } from '../../utils/sessions'

export default defineAuthenticatedEventHandler((event) =>
  sessions.revokeOthers(event.context.user, event.context.session),
)

// server/api/profile/sessions/[id].delete.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { getRouterParam } from 'nuxt/server'

import { sessions } from '../../../utils/sessions'

export default defineAuthenticatedEventHandler((event) =>
  sessions.revoke(event.context.user, event.context.session, getRouterParam(event, 'id') ?? ''),
)
```

In the page above:

```ts
import { devicesRow } from '@mttzzz/nuxt-stack/profile/devices'
import { readStateOf } from '@mttzzz/nuxt-stack/query'

const sessions = useQuery({ queryKey: ['devices'], queryFn: () => request('/api/profile/sessions') })
/* A device signed out elsewhere answers 404: the list is read again whatever the answer, or its line could never go. */
async function signOutOf(address: string) {
  try {
    await $fetch(address, { method: 'DELETE' })
  } finally {
    await sessions.refetch()
  }
}
const entrance = computed<ProfileSection>(() => ({
  id: 'security',
  title: 'Где вы вошли',
  icon: 'i-lucide-monitor-smartphone',
  ...readStateOf(sessions, 'Устройства не загрузились'),
  rows: sessions.data.value
    ? [
        devicesRow({
          sessions: sessions.data.value,
          end: (id) => signOutOf(`/api/profile/sessions/${id}`),
          endOthers: () => signOutOf('/api/profile/sessions'),
        }),
      ]
    : [],
}))
```

- Instead of words `readStateOf` takes a function of the error, to name a refusal in the words of the server and an outage in its own:
  `(error) => (isOutage(error) ? 'Устройства не загрузились' : failureText(error, { fallback: 'Устройства не загрузились' }))`. **Never
  `failureText` for an outage here:** it tells the strip over the page that the person knows, the strip falls silent, and nobody reads the
  list again when the server is back. `undefined` for an outage is no better: an opened section covers the strip, and the person sees
  placeholders without a word.
- The time is that of the last prolonging of the session, which Better Auth does once per `session.updateAge` (a day by default).
- Windows 10 and 11 and the versions of macOS and Android are told apart only with the `platformVersion` column (see sessions.md).
- The row's `id` is `devices`; spread it to add `quick: true` or another `label`.

## Telegram

`useTelegramRow()` of [`/telegram/client`](telegram.md#connecting-people--telegramlink) makes this row whole for a portal with
`stack.telegram`. With a server of your own:

The row says what is known (`state`, `account`, `last`, `bot` without `@`) and calls four functions of the portal. The window opens on
«Подключить»; a computer gets a code for the phone's camera and the link, a phone only the link.

- `invite()`: a link that connects once, `{ url: 'https://t.me/<bot>?start=<token>', expiresAt }`. Asked for when the window opens, not at
  the press, so that no browser takes it for a popup. The tab trusts `expiresAt` within one minute to one hour; after it the window stops
  asking and offers a new one. A link that has not come in 20 seconds is given up on, with «Повторить».
- `refresh()`: reads the state again. Called every 3 seconds while the window is open, seen and waiting for «Запустить», and at once when the
  person is back to the tab, also while the bot is stopped. A failed read is ignored: the next one asks again, and it must leave the row as
  it was (`refetch()` does, `refresh()` of `useFetch` does not).
- `check()` (optional): sends a trial message and answers `{ text, isOk }`; `isOk: false` is drawn as a warning. If it finds the bot stopped,
  refresh the state inside it.
- `disconnect()` (optional): asked first; `without` says what the person loses.

## Password

`save(present, next)`: the window asks the present password and the next one, shown on demand and not repeated; `min` is checked in the tab,
your server checks it too. `forgot()` (optional) sends the reset link: «Забыли? Пришлём ссылку»; a string it
answers is said instead of «Отправили ссылку на почту», to name the address and how long the link lives. With Better Auth:

```ts
save: async (currentPassword, newPassword) => {
  const { error } = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true })
  if (error)
    throw new Error(error.code === 'INVALID_PASSWORD' ? 'Пароль сейчас не подходит' : 'Не получилось сменить пароль')
}
```

## A new address for signing in

`confirm` on a text row instead of `save`: `send(address)` mails a code to the new address, `check(address, code)` changes it. The window
asks the address, then six digits; a second letter after 30 seconds. A wrong or stale code is said in the words of your server. With Better
Auth's `emailOTP` (`changeEmail: { enabled: true }`; with `portal()` also name `/email-otp/request-email-change` and
`/email-otp/change-email` in `open`):

```ts
confirm: {
  send: async (newEmail) => {
    const { error } = await authClient.emailOtp.requestEmailChange({ newEmail })
    if (error) throw new Error('Не получилось отправить код')
  },
  check: async (newEmail, otp) => {
    const { error } = await authClient.emailOtp.changeEmail({ newEmail, otp })
    if (error) throw new Error(error.code === 'OTP_EXPIRED' ? 'Код устарел. Запросите новый' : 'Неверный код')
    await refetch()
  },
}
```

## An «enter as» visit

As `<AvatarEdit>` learns of it (the session says `impersonatedBy`): a line on top, everything readable, nothing changed.

## Tests of a project

- A `choice` whose options have a `hint` is a radio group in the opened section, without hints it is a list behind «Изменить».
- One device is signed out at once, «Выйти на других устройствах» asks first.
