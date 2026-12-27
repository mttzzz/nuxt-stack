# One page of a person — `/profile`

A portal describes in data what it knows of a person and what can be changed; the package draws it. A new setting is one more row, a new
subject one more section: no page is laid out again. What is not described is absent, never greyed out.

The person stands large on top, the chat with the team beside, the sections are tiles of the height their content gives them. A tile opens
where it stands, growing over its neighbours (a drawer on a phone). The tab needs `@nuxt/ui`; the chat also `@tanstack/vue-query` and
`stack.voice`.

## Turning it on

```ts
// nuxt.config.ts — `avatars` for the person's picture, `voice` for the chat tile
export default defineNuxtConfig({ stack: { profile: true, avatars: true, voice: { news: 'changelog' } } })
```

## A page

```vue
<script setup lang="ts">
import ProfileBoard from '@mttzzz/nuxt-stack/profile/board'
import type { ProfilePerson, ProfileSection } from '@mttzzz/nuxt-stack/profile/types'

const { data: me, refresh } = await useFetch('/api/me')

/* A write ends after the portal has refreshed its data: the board shows the new value. */
async function save(body: Record<string, unknown>) {
  await $fetch('/api/me', { method: 'PATCH', body })
  await refresh()
}

const person = computed<ProfilePerson>(() => ({
  name: me.value!.name,
  email: me.value!.email,
  image: me.value!.image,
  hasPhotoEdit: true,
  onPhoto: () => refresh(),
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
    :person="person"
    :sections="sections"
    chat
    :exit="() => signOut()"
  />
</template>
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
`progress`, a small chart as `bars`, a `quote`), `isLoading` (the tile keeps its place), `failure` (words and «Повторить») and `onOpen`
(called at each opening: what is dear is asked for then). A section whose rows are all empty chips is absent. Row `id`s are unique in the
whole profile: they stand in the address.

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

`quick` rows (two at most) stand on the tile itself. The order of the tiles: what asks for attention, then rich summaries (with `progress`
or `bars`), then the rest, those with more rows first; the first of them, if it asks or sums up richly, is large. Places are found when
the page opens and when its width or its set of sections changes, never while the person works: a cured request does not move its tile.

## Addresses

The address keeps the open section and row: `?section=notify&row=telegram` opens the section, scrolls to the row and lights it, so a link
in a letter leads to the setting itself. Opening by a press is a step of the history; Back, Escape, the cross and a press outside close
the section and the focus returns to its tile.

## An «enter as» visit

As `<AvatarEdit>` learns of it (the session says `impersonatedBy`): a line on top, everything readable, nothing changed.
