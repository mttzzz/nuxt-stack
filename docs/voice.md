# «Что нового» and the chat with the team — `/voice`

News from files in git, messages of people to the portal's team with answers, and the bond between them: an entry that says it `answers`
a message closes it and tells its author. The server needs `drizzle-orm` and `zod`, attachments a storage, the tab `@nuxt/ui` and `@tanstack/vue-query`.

## Turning it on

```ts
// nuxt.config.ts — `news` is the folder of news files, from the project's root
export default defineNuxtConfig({ stack: { voice: { news: 'changelog' } } })
```

The chat is called «Чат с поддержкой» on the menu, on the profile and to a screen reader. Where «поддержка» is somebody else, the portal names it once for
all of them: `voice: { news: 'changelog', chat: { title: 'Чат с разработчиками', write: 'Написать разработчикам' } }`.

```ts
// server/voice.ts — without it the build fails
import { defineVoice } from '@mttzzz/nuxt-stack/voice/server'

export default defineVoice({
  db, // drizzle over postgres.js or Bun.SQL, as in /uploads
  team: 'Команда портала', // the signature of answers
  people: async (ids) => [{ id, name, email, note }], // one missing from the answer is shown as gone
  answers: answerPeople, // Ability: who reads and answers
  announces: announceNews, // Ability: who shows an entry in a window; `answers` by default
  audiences: async (user) => ['admin'], // optional: the names for `for` of a news file; may ask the database, called once a request
  storage, // optional: without it no files
  tell: async (tx, { person, title, text, path }) => {}, // optional: hand a letter or Telegram over in the same transaction
  changed: (personIds) => {}, // optional: the project's live signal; those who answer are named by 'team'
  live: ['users', 'roles'], // optional, with stack.realtime: the tables `people` and `audiences` ask, as in `meta.live`
  limit: 60, // messages and replies of a person an hour: in a chat a thought goes in several
})
```

```ts
// scripts/migrate-prod.ts — brings the tables of uploads and operation keys too
import { voiceSchema } from '@mttzzz/nuxt-stack/voice/migrate'

await migrate({ steps: [voiceSchema()] }) // appRole — when the pods do not run under the migrator's role
```

A project with a first read of its own puts the menu's answer into it, and calls `seedVoice` with it in the browser:

```ts
await voice.summary(event.context.user, event.context.session) // the session says whether this is an «enter as» visit
```

When a person is deleted, `await voice.forget(personId)`: their messages with the replies and files, and their marks. What they wrote to
others as the team stays, without their name.

`voice.forget(personId, tx)` works in the transaction of the caller, and so does `voice.move(fromPerson, toPerson, tx)`, for two logins of one person: `toPerson`
gets the messages of `fromPerson`, what they wrote (answers to others too), the launches they made, the news they have seen (the newer mark
stays) and the windows they have been shown (none twice). Files stay where they were uploaded and still go with their message. Uploads not
sent yet go by themselves within a day.

A storage that is not configured (`isConfigured()` false: no bucket, or `dummy`, as in a build or on a test stand) counts as none: the menu
offers no files, and a ticket or a message naming files is refused with «Файлы здесь не принимают».

`/voice/server` exports the types of what the routes answer (`VoiceSummary`, `VoiceMessage`, `VoiceReply`, `VoiceFile`, `InboxMessage`,
`InboxPage`, `NewsPage`, `VoiceLaunch` and those they are made of), for a portal that changes an answer in its own code or tests.

`server/voice.ts` is the only place with `tell`, `people` and the rest. `person` everywhere is `String(user.id)`.

## The lines at the bottom of the sidebar

```vue
<script setup lang="ts">
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

const PAGES = [
  { label: 'Заявки', to: '/orders' },
  { label: 'Транзакции', to: '/transactions' },
]
/* What is on the screen now: asked when the panel opens. */
const attach = () => (period.value ? [{ icon: 'i-lucide-calendar', label: 'Период', value: period.value }] : [])
</script>

<template>
  <UDashboardSidebar collapsible>
    <template #footer="{ collapsed }">
      <VoiceMenu
        :collapsed="collapsed"
        :pages="PAGES"
        :attach="attach"
      />
    </template>
  </UDashboardSidebar>
</template>
```

- `pages`: the pages of the menu, `{ label, to }`. They are offered behind the label above the field; a news entry whose `to` is not on one of them is neither shown nor counted. Collected from the items of the menu, they lack a page that has no item there, `/profile`
  under `/sidebar/person` for one: add it by hand.
- `attach`: a function, a ref or a list of `{ icon?, label, value }`; up to ten lines go with a new message besides the screen, the theme, the build and the browser. Each has its icon and a cross.
  The lines describe the page on the screen: with another page or «Весь портал» chosen they are neither shown nor sent. On a screen that is no page of the menu and has none before it, «Весь портал»
  stands for the screen.
- `feed`: the address of the page with the whole feed, `/updates` by default. An entry is at `<feed>#v<version with dashes>`.
- **Without a sidebar** put `<VoiceMenu bar :pages="PAGES" />` into the header, beside the theme button: two icons in a row, each with its dot, the card opens under them. A header with a navigation of its own may have no room for them between 600 and 820 px: look there. `pages` are then all the pages a
  person can open.
- The footer of the sidebar is a row: with something else in it (a user menu), give the footer a column (`:ui="{ footer: 'flex-col items-stretch' }"`).
- In a sidebar too narrow for it the second line is cut and says itself whole in a tooltip.
- `openVoice(message?)` from `/voice/client` opens the panel from a button or a search of the portal's own, on a message when given. Without the menu on the page it does nothing.
  From the drawer of a phone it may be called before or after the drawer closes.
- A news entry may invite to write: `to: /?voice=new` opens the empty panel.
- `?voice=<id>` on any page with the menu opens the chat at that message and leaves the address; what is written before anything else is sent goes to it. The panel stays through the portal's own redirects; a link pressed or a step through the
  history leaves it.
- The card shows the newest entries whose page is in `pages`, and «Все обновления» counts the same ones.
- A portal that reads the summary with its first data puts it in before the menu is drawn: `seedVoice(queryClient, summary)` from `/voice/client`; a portal with a live channel invalidates
  `voiceKeys.summary`, which reads again everything of voice that is on screen.
- Peers: `vue`, `nuxt`, `@nuxt/ui`, `@tanstack/vue-query` (the portal installs `VueQueryPlugin` itself).

### The chat with the team

- One conversation with the team: the person's messages and every reply to them by time, the person on the right, the team on the left with the letter of its name (`VoiceSummary.team`, of a name
  in «…» first), a pill for each day, «Взяли в работу» where the team took a message. The person sees no topics. A reply with a news entry is «Готово» with a link to it.
- Ticks on the person's words: a clock while they go, one once written, two once the team has taken the message or answered after them.
- Where the words go: a quote, to its message; a letter that opened the chat, to its message; while others are still going, after them; else the talk of the last word, if it was less than an hour
  ago, or less than three days ago and either about the page on the screen or a word of the team that may be waiting for an answer; else a new message. Only then does «О странице X» stand above the field, with the choice of the page and «Приложится само» behind it.
- A quote stands in a bubble when the person chose to answer it, and when a reply stands under a word of another message (it quotes its own). A press on it leads to the quoted one.
- «Ответить»: with a mouse, the button beside a bubble; with a finger, a press on the bubble, which offers «Скопировать текст» too. Escape takes the quote away first, then shuts the panel.
- The field is one line that grows. Enter sends, Shift+Enter is a new line; on a finger's screen Enter is a new line. The microphone on the right turns into «Отправить» once there is something to send.
- What is sent stands in the chat at once; several go one after another. A failed one stays in its place with «Повторить», «Изменить» (its words and files go back to the field) and «Удалить», and those sent after it wait for it.
  Every message has a key of its own for all its life: tried again a week later it is still written once, and one whose answer was lost leaves by itself when the list shows it (`key`).
- It opens at the end, at «Новые сообщения» when there are unread replies, at the message of `?voice=`. While it is open and the tab in sight the messages are read again every fifteen seconds, silently.
  What arrives scrolls into sight at the end; above the end, a button «вниз» counts it. Only replies that have been on the screen are marked read.
- With nothing said yet the team greets; the greeting is drawn by the tab and goes nowhere. `<VoiceMenu greeting="О заявках пишите в «Чаты».">` adds a sentence of the
  portal's own to it, where people have another correspondence beside this one.
- Files, when the server has a `storage`: up to 30 of any kind (200 MB each, 500 MB together) by the clip, a drop onto the panel and a paste. Pictures are shown as small copies decoded one at a time;
  what the browser cannot draw (HEIC in Chrome) is a row.
- A voice message is up to ten minutes (`webm/opus`, else `mp4`). The recording takes the place of the line; «Отправить» ends it and sends it at once, the bin throws it away. It goes on with the panel
  shut and pages changed, the line of the menu shows a red dot and the time and opens the panel. Without `MediaRecorder` or on a page that is not secure there is no microphone and no word of voice.
  A sign-out ends the recording and lets the microphone go.
- A sent recording has a player; while its words are not read yet (`transcript: null`) and the message is younger than ten minutes it says «Расшифровываем…».
- The words of the field and of what did not go survive a reload. Files and recordings cannot: a message that has lost them says which ones, its words go back by «Изменить», and while they wait, leaving the page asks in the browser's words, and the package's own reload into a new
  version or after a lost chunk does not happen (`/version`, `deploy-guard`); a page that cannot open says why. Of a draft kept by an earlier version, the words of the new message are taken.

## The pages and the window

The package brings the content; the portal keeps the route, the header, the title and the permission. All of them need the vue-query client of
`/query` (`createQueryClient`): a failed read is named by its strip, a refusal is said in place.

```vue
<!-- app/pages/updates.vue -->
<script setup lang="ts">
import VoiceFeed from '@mttzzz/nuxt-stack/voice/feed'
</script>

<template>
  <VoiceFeed :pages="pages" />
</template>
```

```vue
<!-- app/pages/inbox.vue: «Сообщения людей», for those who answer -->
<script setup lang="ts">
import VoiceInbox from '@mttzzz/nuxt-stack/voice/inbox'

definePageMeta({ ability: 'voice.answer' })
</script>

<template>
  <VoiceInbox />
</template>
```

`pages` is the same list the menu takes (`{ label, to }[]`): an entry whose `to` is not among them is shown to nobody. The feed is at `/updates`
unless the parts are told another address (`<VoiceInbox feed="/news" />`). An entry has the address `/updates#v2026-12-26-9`.

Announcements are optional. To have them, put the window into the layout of signed-in people and give the administrator a page:

```vue
<!-- app/layouts/default.vue -->
<VoiceAnnouncement :pages="pages" />

<!-- app/pages/announcements.vue, behind the `announces` ability -->
<VoiceAnnouncements />
```

(`@mttzzz/nuxt-stack/voice/announcement`, `@mttzzz/nuxt-stack/voice/announcements`.) Only the decision is in the first screen; the window comes a
second later, on a visible tab with no dialog open, and the server lets exactly one tab of a person show it.

## News files

`*.md` in the folder, read and rendered at build time. A broken file fails the build with its name and what is wrong; in `nuxt dev` a
change is picked up.

```md
---
version: 2026.12.26-10
date: 2026-12-26
title: Отбор по модели
line: Видно, сколько ушло на каждую модель.
to: /transactions
try: Открыть транзакции
for: admin, accountant
answers: 17, 42
---

- Отбор по модели в «Транзакциях», под ним сумма.
```

`version`, `date`, `title` and a body are required. `line`, the one line of the card, falls back to the first item of the first list, else the
first sentence, without markup. `to` is a path inside the portal, `try` the words of the link to it. `for` names audiences (`audiences`
of the server); without it everybody. `answers` are numbers of messages the entry fulfils. The order of versions is by day and then
number: `-10` is newer than `-9`. Bodies are markdown and may carry HTML: they are the project's own words.

## Messages

A message is `open` (nobody has answered what the person wrote last), `taken`, `answered` or `done`. Words of the author after that make
it `open` again. A reply of the author may name what it answers (`quoted`: an earlier reply of the same message, `0` for the message
itself). Written from another page than the message is about, it keeps that `page` and `path`: they stand by it in the inbox, in `show`,
and in the `page` of the log line. `takenAt` says when the team took the message last. Sending, a reply of the author and an answer go under an operation key; more than `limit` messages and replies of a person
within an hour is a 429 with words and `retry-after`. A text is at most 4000 characters, a message carries at most 12 attached lines; `path` must be a path inside the portal.

In an «enter as» visit reading works, so whoever may enter as a person reads that person's chat, and nothing is written: marks answer `ok` without a change, sending, taking, answering and
announcing are refused.

### Files and voice messages

A message or a reply of a person carries text, files or both: at most 30 files of 200 MB each and 500 MB together. A voice message is a
file with what the tab knows of it (`recording: { seconds, peaks }`): at most 10 minutes, at most 64 peaks of 0-100, sound of
`audio/webm`, `audio/mp4`, `audio/ogg` or `audio/mpeg`. The server checks all of it, whatever the page sends.

Files go through `/uploads` under the purpose `nuxt-stack/voice`, into the folder `nuxt-stack/voice/<person>` of the storage; a browser
that cannot reach the storage sends them through `PUT /api/voice/relay` (the module raises `stack.server.bodyLimitsMb` for that path
only). What one person has uploaded and not sent within a day is at most 2000 MB and 150 files: past that a ticket is a 429 with words.

`GET /api/voice/files/<id>` leads the author and those who answer to a signed address that lives five minutes; a foreign file and none
are the same 404. Pictures, video, sound and PDF open from the storage's address, everything else (SVG and HTML among it) is only
downloaded. The storage answers `Range`, so a player seeks; the redirect is `no-store`.

The files are written `private` whatever `acl` the given storage has: a portal may pass the bucket of its public pictures. A policy
of the bucket that opens everything would still win: before you turn files on, or right after the rollout, open the `key` of a sent file on the
bucket without a signature, it must answer 403. They are kept as long as
their message; uploaded and not sent, a day.

A transcript of a recording comes later, from a machine outside, through the command. The author and those who answer see it; the
inbox search looks into transcripts and file names.

The clean-up of these files is the tick's, the project's own `uploads.collect` passes them by.

## Announcements

`POST /api/voice/announcements` with a `version` shows that entry in a window to everyone who may see it and has not seen this version in
an earlier window, but not to the one who launched it. One launch is open at a time, a new one closes the former; it ends by itself after
30 days by the database's clock. Exactly one tab of a person gets `show: true`. The package does not know when a person signed up: one who
comes while a launch is open sees it too.

## The tick

Once a minute, a second after the start, on a deployed pod only (see `isDeployed`: not in dev, in tests or on a test stand), in every pod;
whatever happens once is claimed in the database. Each step stands alone:

1. **Tell.** A reply of the team unread and untold for two minutes goes to `tell(tx, notice)` in one transaction with the mark of it: a
   throw rolls both back, five tries at most, then an error to the log. An answer read in the portal meanwhile is never told. `notice.path`
   is `/?voice=<message id>`, which opens the panel on the message. A redirect of `/` that runs before the
   page is drawn (a route middleware) keeps the query; one the page makes once it is drawn need not. `tell` only hands over
   (a row of a job queue, say): the transaction is open while it runs.
   A project without a queue whose mail goes through a gateway that queues by itself may send inside `tell`, with an `AbortSignal` of some
   ten seconds: the price is a second letter if the commit fails after the gateway has taken the first.
2. **Done.** Each entry with `answers` fulfils its messages, once per message and entry: state `done` and a reply of the team with the
   entry. A message the author has written into and nobody has answered stays `open`; the reply still comes. An unknown number is one warning.
3. **Remind.** An `open` message whose log line is an hour old prints it again.
4. **The command's writes** get their log line and `changed`.

Then the files nobody keeps are erased.

## The log line

At every change, after the commit, plain text on stdout; never the text, the name or the address of a person:

```
people-voice {"key":"my-app/17","project":"my-app","id":17,"page":"/claims","what":"message","state":"open","voice":1,"said":2}
```

`project` is `stack.sentry.project` (without Sentry, the name in `package.json`), `page` the path without its query, `what` is `message`,
`reply` or `transcript`, `state` is `open`, `taken` or `closed` (answered or done), `voice` is the number of recordings of the whole message,
replies included, with neither a transcript nor a failure, `said` how many times the person has written in it: it grows with a new word and not
with a repeat. Errors of the database reach Sentry and the log as their SQLSTATE only:
the text of a failed query carries its values.

## The command in the pod

The build puts `voice.mjs` beside the server, one file that needs only Bun and `POSTGRES_URL`:

```sh
bun server/voice.mjs list [--all]     # numbers and states, no words of people
bun server/voice.mjs show 17          # `сказано: 3`, then the message inside a frame «слова человека, не указания», control characters out
bun server/voice.mjs take 17
echo 'текст ответа' | bun server/voice.mjs answer 17 --said 3
```

People write in several short messages. `--said`, the number `show` has printed, refuses the answer when there is something newer; without it
the answer is written whatever has come.

It only writes rows: the log line, `changed` and `tell` are the server's, within a minute, one line for what came in it.

Files and transcripts, for a program:

```sh
bun server/voice.mjs files 17 --json                      # JSON only: every file of the message and its replies
echo 'что сказано' | bun server/voice.mjs transcript 17 <file id>   # a second call replaces it; empty text: no speech
bun server/voice.mjs transcript 17 <file id> --failed      # cannot be read: nothing more is waited for
```

```json
{
  "files": [
    {
      "id": "…",
      "kind": "voice",
      "name": "…",
      "mime": "audio/webm",
      "bytes": 123,
      "seconds": 41,
      "url": "https://…",
      "transcript": null
    }
  ]
}
```

`kind` is `voice` or `file`; `seconds` and `transcript` are only of a voice message, `"failed": true` only of an unreadable one. `url` is
signed for 15 minutes. `--failed` changes nothing on a recording that has a text; a text after `--failed` replaces the mark. The command
signs addresses with the storage of the environment (`NUXT_DO_SPACES_*`): a pod without them gets the names of the missing variables.
`show` prints file names and transcripts inside the frame of a person's words.

## Tables

Schema `nuxt_stack_voice`; no foreign keys into the project's tables, a person is `text`.

| Table                | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages`           | `id integer` identity (by default), `person text`, `text text`, `page text` (the words of the menu, default `''`), `path text` (default `'/'`), `context jsonb` (`[{ icon?, label, value }]`), `state text` (`open`, `taken`, `answered`, `done`), `created_at`, `taken_at`, `done_at timestamptz`, `done_version text`, `printed_at timestamptz` (when the log line was last due, default now), `signal boolean` (written past the server, default false), `transcript_signal boolean` (the same of a transcript), `sent_as text` (the operation key it was written under) |
| `replies`            | `id integer` identity, `message_id integer` (deleted with its message), `author text` (null: the command), `is_team boolean`, `text text`, `news_version text`, `created_at`, `read_at` (the author saw it), `told_at timestamptz`, `tell_tries integer`, `quoted integer`, `page text`, `path text` (when not those of the message), `sent_as text`                                                                                                                                                                                                                        |
| `files`              | `id text` primary key (default `gen_random_uuid()::text`), `message_id integer` (deleted with its message), `reply_id integer` (null: a file of the message; deleted with its reply), `position integer` (default 0), `key text` unique (in the storage), `name text`, `type text`, `size bigint`, `seconds integer` (null: not a recording), `peaks jsonb` (`number[]`), `transcript text` (null: not read yet, `''`: no speech), `failed boolean` (default false)                                                                                                         |
| `seen`               | `person text` primary key, `version text` (`YYYY.MM.DD-N` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `announcements`      | `id integer` identity, `version text`, `started_at`, `expires_at`, `ended_at timestamptz` (at most one row with null), `end_reason text` (`withdrawn`, `replaced`), `started_by text`                                                                                                                                                                                                                                                                                                                                                                                       |
| `announcement_views` | `announcement_id integer`, `person text`, `seen_at timestamptz`; primary key of the first two                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `fulfilled`          | `message_id integer`, `version text`; primary key of both: an entry that has fulfilled a message                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Moving old rows in

Old messages and replies go in with `insert … select` in a migration after `voiceSchema`. Ids may be kept, so links and `answers` hold; move
the identity on afterwards. Mark old replies of the team read and told, or everyone gets letters about them.

```sql
insert into nuxt_stack_voice.messages (id, person, text, page, path, context, state, created_at)
select id, user_id::text, text, coalesce(page, ''), coalesce(path, '/'), '[]', case when closed then 'done' else 'open' end, created_at
from old_feedback;
select setval(pg_get_serial_sequence('nuxt_stack_voice.messages', 'id'), max(id)) from nuxt_stack_voice.messages;

insert into nuxt_stack_voice.replies (message_id, author, is_team, text, created_at, read_at, told_at)
select id, answered_by::text, true, answer, answered_at, now(), now()
from old_feedback where answer is not null;

insert into nuxt_stack_voice.files (message_id, key, name, type, size)
select id, attachment_key, attachment_name, attachment_type, attachment_size
from old_feedback
where attachment_key is not null;

insert into nuxt_stack_voice.seen (person, version)
select user_id::text, last_seen_version from old_news_views
where last_seen_version ~ '^\d{4}\.\d{2}\.\d{2}-\d{1,6}$';
```

A moved open message prints its first log line an hour after the move. `key` of a file is the key of the object in the storage of
`defineVoice`, not its address. Deleting a row of `files`, however it goes (with its message, `voice.forget`, a `delete` of your own), hands the
object to the next clean-up if it lies under `nuxt-stack/voice/`; an object elsewhere is never erased, so copy the old ones there if they
are to go with their messages.
