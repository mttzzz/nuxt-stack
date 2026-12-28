# Live data — `/realtime`

With `stack.realtime` every query on a signed-in person's screen is read again when a row it is made of changes, whoever has changed it: a page, a job, a
migration, SQL by hand. Nobody sends and nobody listens: the project says once per table who may hear of a row, and once per query which tables it is made of.
Live messages are only an improvement: without them every page works by its own rules, and no write fails because of them. The gate and Centrifugo are one for all
portals ([realtime-gate.md](realtime-gate.md)); this page is the portal's side.

## Turn it on

The portal already has `stack.access` (`defineSessionPlugin` on the server, `provideAccess` in the tab), a drizzle database and vue-query from
[`createQueryClient`](errors.md#request-client--query-requires-tanstackvue-query). Add `centrifuge` `^5.9.0` to its dependencies.

### 1. Config

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  stack: {
    sentry: false, // yours stays as it is
    access: true,
    realtime: true,
  },
})
```

| Variable            | Meaning                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `REALTIME_GATE_URL` | address of the gate inside the cluster. Without it nothing is sent, the pages work, and the log says so once    |
| `REALTIME_GATE_KEY` | the key of this portal. An address without a key, or an address that is not one, stops the server from starting |

The ingress of the portal's host leads `/connection/` to Centrifugo ([what the cluster gives](realtime-gate.md#what-a-portal-needs-from-the-cluster)).

### 2. `server/realtime.ts`

Without this file the build fails. The topics are listed once, in a type both sides import:

```ts
// shared/types/realtime.ts
import type { Changed, Told } from '@mttzzz/nuxt-stack/realtime'

export interface Topics {
  import: Changed<{ percent: number }> // a mark: what is made of it is read again; its data are for `useRealtime`
  menu: Changed // a mark for everybody
  notice: Told<{ id: string; title: string }> // data: they come to the tab by themselves, no read follows
}
```

```ts
// server/realtime.ts
import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'
import { eq } from 'drizzle-orm'

import type { Topics } from '#shared/types/realtime'

import { claims, members } from './db/schema'
import { tables } from './realtime-tables'
import { db } from './utils/db'

export default defineRealtime<Topics, 'menu'>({
  db,
  tables,
  // The person's circles beside `all`, `user/<id>` and `session/<id>`: by what they may see.
  circles: async ({ user }) => {
    const rows = await db.select({ id: members.partnerId }).from(members).where(eq(members.userId, user.id))
    const partners = rows.map(({ id }) => `group/partner-${id}` as const)
    return user.permissions.includes('viewClaims') ? [...partners, 'group/staff'] : partners
  },
  // Who may hear an open record, `item/claims/<id>`; the kind is the name of a table. No rule: nobody.
  items: {
    claims: async (user, id) => {
      // `id` is what the tab has sent: for a `uuid` column check its form first.
      const [claim] = await db.select({ managerId: claims.managerId }).from(claims).where(eq(claims.id, id))
      return user.permissions.includes('viewClaims') || claim?.managerId === user.id
    },
  },
  // Topics that may be told to `all`, and why. Their names stand in the second type argument too.
  toAll: { menu: 'the menu of everybody is built from it' },
})
```

In the graceful shutdown, before the pools, let what is on the way leave: a `close` step `{ name: 'живые сообщения', close: () => realtime.idle(), timeoutMs: 5_000 }`.

### 3. The list of tables

Every table of the schema is in it: `watch(…)`, or a sentence why nobody hears of it. It is a file of its own, the migrator imports it too.

```ts
// server/realtime-tables.ts
import { defineTables, watch } from '@mttzzz/nuxt-stack/realtime/changes'

import { auditLog, claimFiles, claims, members, notices, partners, sessions } from './db/schema'

export const tables = defineTables({
  claims: watch(
    claims,
    ['id', 'partnerId', 'managerId'],
    (row) => [`item/claims/${row.id}`, `group/partner-${row.partnerId}`, `user/${row.managerId}`, 'group/staff'],
    { noise: ['syncedAt'] },
  ),
  // A child row reaches the open record it belongs to.
  claimFiles: watch(claimFiles, ['claimId'], (row) => [`item/claims/${row.claimId}`, 'group/staff']),
  partners: watch(partners, ['id'], (row) => [`group/partner-${row.id}`, 'group/staff']),
  members: watch(members, ['userId', 'partnerId'], (row) => [`user/${row.userId}`, `group/partner-${row.partnerId}`]),
  notices: 'told as data: the topic notice',
  sessions: 'no page shows them live',
  auditLog: 'nobody looks at it live',
})
```

### 4. The migrator step

```ts
// scripts/migrate.ts
import { migrate } from '@mttzzz/nuxt-stack/migrate'
import { realtimeSchema } from '@mttzzz/nuxt-stack/realtime/changes/migrate'

import { tables } from '../server/realtime-tables.ts'

// `appRole`: the database role of the pods, when it is not the migrator's.
await migrate({ steps: [realtimeSchema({ tables, appRole: 'my_app' })] })
```

The step installs, changes and removes the triggers by itself and says nothing when nothing has changed. It runs after all other steps, wherever it stands.

### 5. The tab

```ts
// app/plugins/realtime.client.ts
import { provideRealtime } from '@mttzzz/nuxt-stack/realtime/client'

import type { Topics } from '#shared/types/realtime'

export default defineNuxtPlugin(() => {
  provideRealtime<Topics>({
    // One handler for each `Told` topic, none for a `Changed` one.
    notice: {
      apply: (client, notice) => {
        client.setQueryData<Topics['notice'][]>(['notices'], (list) => list && [notice, ...list])
      },
    },
  })
})
```

Call it once, after the plugins of `provideAccess` and of vue-query: Nuxt runs plugins by file name. Then every query says what it is made of:

```ts
// app/queries/claims.ts
import { queryOptions } from '@tanstack/vue-query'

export const claimsQuery = queryOptions({
  queryKey: ['claims'],
  queryFn: ({ signal }) => $fetch('/api/claims', { signal }),
  meta: { live: ['claims', 'partners'] }, // every table the endpoint reads
})

export const claimQuery = (id: string) =>
  queryOptions({
    queryKey: ['claims', id],
    queryFn: ({ signal }) => $fetch(`/api/claims/${id}`, { signal }),
    meta: { live: [['claims', id], 'claimFiles', 'partners'] }, // one row by its id, and tables
  })

export const noticesQuery = queryOptions({
  queryKey: ['notices'],
  queryFn: ({ signal }) => $fetch<{ id: string; title: string }[]>('/api/notices', { signal }),
  meta: { live: ['notice'] }, // the topic that writes into it
})
```

## Circles and rights: who hears what

A message goes to **circles** of people. A tab hears the circles it is in.

| Circle             | Who hears                                                       | Who joins the tab          |
| ------------------ | --------------------------------------------------------------- | -------------------------- |
| `all`              | every tab of the portal                                         | the package                |
| `user/<id>`        | every tab of the person                                         | the package                |
| `session/<id>`     | the tabs of one sign-in: the id of the session, never its token | the package                |
| `group/<name>`     | whoever `circles` names                                         | the server, with each pass |
| `item/<kind>/<id>` | whoever has the record open and is let in by `items[kind]`      | the tab, `useItem`         |

- **A row told to nobody's circle is silently stale.** What `watch` names must be what `circles` hands out. The usual miss is the staff's list of everybody's
  records: it needs a circle of its own, `group/staff` above.
- **The narrowest circle.** `all` is for what is on everybody's screen and changes rarely: `tell` takes it only with a topic of `toAll`; `watch` may answer
  `['all']` for a dictionary. A name after the kind is latin letters, digits and `_ . ~ / -`, up to 128.
- **Build circles from ids, never from names people type.** A group called «two words» gives no circle: it is left out, the log names the function or the table
  once, and nobody hears of its rows. A slug `staff` is worse: its members would join `group/staff` and hear what the staff does.
- A message carries a topic and ids, not rows: the read it causes goes through the portal's own checks.
- Circles are those of the moment the pass was given: **after a change of rights call `realtime.end` or `realtime.move`** (below). A watched table of rights
  changes screens, not the circles of a live connection.
- A pass cannot be taken back before its 10 minutes are over. After `end` the tab asks for a new one, which reads the session from the database, past Better
  Auth's `cookieCache`. In an «enter as» visit the tab hears what the person seen hears, and does not count for `isPresent`.

An open record. Its circle is joined while the component lives, and the queries that name its row are read again when it is joined:

```ts
// app/composables/useClaimLive.ts
import { useItem, useRealtime, useRealtimeState } from '@mttzzz/nuxt-stack/realtime/client'

import type { Topics } from '#shared/types/realtime'

export function useClaimLive(id: () => string) {
  useItem(() => `claims/${id()}`)
  // Not a query (a progress, a sound, a mark): every message, while the component lives. Send no requests from it.
  const percent = ref(0)
  useRealtime<Topics>({ import: (progress) => (percent.value = progress.percent) })
  return { percent, screen: useRealtimeState() }
}
```

## `live` of a query

| `live`                     | The query is read again after                              |
| -------------------------- | ---------------------------------------------------------- |
| `['claims', 'partners']`   | any row of these tables that the tab hears of; a topic too |
| `[['claims', id]]`         | this row (the id is a string)                              |
| `'changes with a release'` | never: a sentence says why the query is not live           |
| with `every: 300` beside   | the same, but not more often than once in 300 s            |

- **Name every table the endpoint reads**: joins, relations of `db.query`, permission checks, the tables of a view. What is not named stays old until a reload:
  while the connection is on and nothing was missed, a live query is read for no other reason, not on return to the tab, not when its page is opened again, not
  when the network is back. Its `staleTime` and `refetchOnReturn` hold only without a connection; `refetchOnMount: 'always'` and `staleTime: 'static'` stay.
- A query with neither tables nor a reason is red in the `liveQueries` guard and a finding of the inspection. `refetchInterval` beside `live` is red too.
- Copy a row into a form when it opens (`useEditForm`), never `v-model` on query data: the next read replaces it.

**When it is read again.** Messages are merged: 0.3 s after the last one, 2 s after the first at most. Then each tab waits a random part of `n × cost / 3`, where
`n` is how many connections heard the message and `cost` what the read costs the server, and it does not read a query sooner than the greater of `20 × cost`
and `n × cost / 3` after its last read. 40 people and a read of 23 ms: up to 0.3 s more. 1,500 and 23 ms: up to 11 s. 1,500 and a report of 1 s: minutes.

- `cost` comes from `Server-Timing` of `defineProtectedEventHandler` and `defineAuthenticatedEventHandler`; a read of another handler counts as 25 ms.
- The person who has just written something does not wait; one who has just come back to the page waits 2 s at most. A hidden tab reads when it is shown. A read
  in flight is not cut off but repeated once. While a mutation with `onMutate` runs, nothing is read over what it shows.
- Such a read carries `x-realtime-read: 1` and goes to the server past the browser's cache. At most three run at once in a pod, the rest wait in order; an
  ordinary request never waits behind them. The header goes on what `queryFn` sends at once: a request after an awaited one counts as ordinary. Pass `signal`.

**The first read.** A page read before the connection was there is read once more after it, unless the first read brings the positions of the circles: answer with
`positions: await realtime.positions(event.context)`, asked **before** the data are read, and give them to `seedRealtime(data.positions)` in the tab.

## Topics: marks and data

A changed row needs no `tell`. `tell` is for what is not a row: a progress, a line of a chat, a notice as data.

|                   | `Changed`                                 | `Told`                                                      |
| ----------------- | ----------------------------------------- | ----------------------------------------------------------- |
| What the tab does | reads again the queries with it in `live` | calls `apply` of `provideRealtime`, no read follows         |
| Use it for        | the rule: a counter, a state, a list      | what is written once, belongs to its reader, needs no order |

```ts
// server/utils/realtime-people.ts
import { createSessions } from '@mttzzz/nuxt-stack/sessions'

import type { Topics } from '#shared/types/realtime'

import { sessions as table } from '../db/schema'
import realtime from '../realtime'
import { db } from './db'

export async function notify(userId: string, notice: Topics['notice'], other: () => Promise<unknown>): Promise<void> {
  // The same `key` within five minutes is written once, whoever repeats it: a job run again, two pods with one task.
  await realtime.tell(`user/${userId}`, 'notice', notice, { key: notice.id })
  // Has the person a tab open? `undefined`: it cannot be known now.
  if ((await realtime.isPresent(userId)) !== true) await other()
}

/** From one partner to another: the connections change their circles without a break. */
export const moved = (userId: string, from: string, to: string): Promise<void> =>
  realtime.move(userId, { join: [`group/partner-${to}`], leave: [`group/partner-${from}`] })

/** Ended sessions and changed rights: the connections are closed and come back with a new pass, if there is a session. */
export const sessions = createSessions({
  db,
  table,
  // Also those under whose names the person had entered.
  onEnded: ({ userId, sessions: ended }) => realtime.end([userId, ...ended.map((session) => session.userId)]),
})
```

For the sign-out and Better Auth's own endpoints: `databaseHooks: { session: { delete: { after: async ({ userId }) => realtime.end(userId) } } }`.

- **After the commit, never inside `db.transaction`:** the tab reads at once and would get what was before.
- `tell` takes one circle or a list. It never throws and holds the caller for 150 ms at most. What the gate has not taken is made up for when it is back: its
  circles read their screens again, a topic for `all` is sent as it was. A script that tells ends with `await realtime.idle()`.
- What the gate refuses is a defect of the portal and stands in the log as an error, a wrong key too, but that is tried again. A wrong circle, a topic for `all` that is not in `toAll` and a message over
  4 KB are logged without a gate too.
- `apply` runs once for each message, in the order of its circle; what the history no longer holds comes as a re-read of the live queries. A topic is never named
  like a table. An old tab passes over a topic it does not know: the data of a topic only grow, another shape is another topic.

## Changed tables

The trigger writes the change in the transaction of the write, so nothing is lost with a pod or a gate that is down.

- **One word for a table:** the export name of the drizzle table, the key in `defineTables` and the name in `meta.live`. The guard `liveTables` checks it.
- `watch(table, columns, circlesOf, { noise })`: `circlesOf` gets the named columns alone, as they were and as they are, so a row that moves from one partner to
  another tells both. Dates, lists and custom types cannot be named; `bigint` in `bigint` mode comes as text. It sees no other row: a child row reaches
  `item/claims/<claimId>`, or a group by an id it holds itself.
- **Name the primary key, or leave it out on purpose.** With it a message names the rows (up to 50 a circle), and a page of one record does not read again for
  another one. A statement with more than 200 different sets of the named columns names no rows and goes to `all`; with the key, any 200 rows are that many.
  Without the key a bulk change stays one line for each group, but every page of the group reads again.
- An update that changes nothing says nothing. `updated_at` is noise by itself; `noise` adds columns nobody looks at. A `circlesOf` that throws tells
  everybody; a circle that is none is left out, the others hear. The log says so.
- A write does not fail because of the log, and other roles need no rights on it. Not seen: a write straight into a partition, past its parent, or with
  `session_replication_role = replica`.
- Until the step has run after a migration, a dropped column makes every change «any row». A column of the drizzle schema that the database has not stops the
  migrator in words.
- At least once: a pod that dies in the middle of a pass repeats it. After ten minutes with nobody reading the log, or a silent gate, everybody reads again.
- `realtime.onRows('claims', (ids) => …)` is for rows a pod keeps in its memory, so that it does not answer with the old one. Every pod hears it for itself,
  without `ids` when any row may have changed, and once so at the start. A read that a message has caused waits until its pod has heard (about 1 ms). An
  answer of another kind that must not be old, the one right after a write that another pod may have made: `await realtime.caughtUp()` before it.
- **The package's own parts.** `/voice` and `/telegram/link` are live once the portal has `stack.realtime` and the migrator has the step: their tables are not in
  `defineTables`, their circles not in `circles`, and their `changed` is not needed. A portal that watches no table of its own calls `realtimeSchema()` without
  `tables` and leaves `tables` and `db` out (the guard `liveTables` still asks for the list, all with reasons). `/avatars` says nothing by itself:
  ``changed: (owner) => realtime.tell(`user/${owner}`, 'profile')``, with `profile: Changed` in `Topics`.

## What a person sees

`useRealtimeState()` speaks of the screen, not of the socket. The package never tells the person of a lost connection: a quiet «данные на 14:02» is yours.

| State                     | Meaning                                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `{ is: 'off' }`           | no live messages here, or not yet: the page lives by its own rules                                                           |
| `{ is: 'live' }`          | the screen is up to date                                                                                                     |
| `{ is: 'behind', since }` | for 3 s or more: the connection is lost, what was missed is still being read, or the page cannot read though it is connected |

- The SDK (`centrifuge`) is loaded after the first screen and the first answer, only for a signed-in person; signing out closes the connection. It is a
  WebSocket, or `http_stream` or `sse` where the network lets no socket through.
- After a sleep, a frozen tab, the back button or another network the server is asked whether it is there, and what was missed comes by itself. A return waits up
  to 3 s for the connection. One the server closes for good goes to Sentry once and is tried again when the person comes back, in five minutes at the earliest.
- For channels of the portal's own: `useRealtimeClient()` (a ref) and `reviveRealtime()` (a new pass, never `setToken('')`). For a look into a tab:
  `realtimeSteps()`, the last 100 turns of the connection. A page of another host: `provideRealtime(handlers, { url: 'https://live.example.com' })`.

## Tests and `nuxt dev`

- Without `REALTIME_GATE_URL` (unit tests, a build) every call is silent: nothing is sent, `isPresent` is `undefined`, `positions` are empty. Mistakes in circles,
  topics and sizes are still logged; `onRows` still works.
- The test stand (`defineTestStack`) of a portal with `server/realtime.ts` starts the real Centrifugo and gate and serves `/connection/websocket`, so e2e tests
  get real live messages (linux x64). With a gate address of your own among the stand's variables it serves no `/connection/*`.
- One message costs one read for each query that names the table: count the requests of a page whose headers have `x-realtime-read`.

In `nuxt dev` there is no gate. To have one, start it beside the dev server:

```ts
// scripts/realtime-dev.ts
import { startRealtime } from '@mttzzz/nuxt-stack/realtime/gate/kit'

const key = crypto.randomUUID()
const kit = await startRealtime({ portals: { 'my-app': key } })
const dev = Bun.spawn(['bun', 'run', 'dev'], {
  env: { ...process.env, REALTIME_GATE_URL: kit.gate, REALTIME_GATE_KEY: key, NUXT_PUBLIC_REALTIME_URL: kit.url },
  stdio: ['inherit', 'inherit', 'inherit'],
})
await dev.exited
await kit.stop()
```

The dev server has no `/connection/*`, so the tab goes to the kit itself: add `runtimeConfig: { public: { realtimeUrl: '' } }` to the config and give
`provideRealtime` the second argument `{ url: useRuntimeConfig().public.realtimeUrl || undefined }`. `kit.url` listens on `127.0.0.1`, so the browser runs on the
same machine. The dev database needs the migrator step.

## The inspection proves it

`nuxt-stack inspect` ([inspect.md](inspect.md)) ends by checking that what `meta.live` says is true. Nothing is written for it: the stand remembers what each
`GET /api/**` asks of the database, rows are touched, and the tab is watched. `--quick` skips it. None of this is in a production build.

| Finding                                       | Meaning                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| «чтение не живое»                             | a query on the screen has no `meta.live`: neither tables nor a reason                                         |
| «таблица не названа в live»                   | the endpoint reads a watched table (a join, a view, a sub-query, a function) that the query does not name     |
| «живая страница читает таблицу без сообщений» | the endpoint of a live query reads a table that `defineTables` excuses with a sentence; the finding quotes it |
| «страница не узнаёт об изменении»             | a changed row changes the answer to the person, and their tab was not told: the circles of `watch` miss them  |
| «страница услышала, но не перечитала»         | the message came, and the query neither marked its data stale nor was read because of a message               |
| «вкладка не слушает живые сообщения»          | `provideRealtime` is called on no page                                                                        |

- The database itself says which tables a query reads, so views and policies count; a function that builds SQL with `execute` goes to the notes of the JSON.
- Rows are changed and put back within one transaction, unseen by anybody. A row the tab has not heard of is changed for a moment, to ask the server whether the
  person sees it: one statement of the database makes that change and undoes it, so a killed or interrupted inspection leaves nothing behind. Sequences move on,
  the project's triggers run.
- What differs between two reads with nothing changed (a time of the reading, a signed link) is left out when the answers are compared.
- No time that has passed is an answer, so a busy machine makes the inspection slower, not blinder: «the tab has not heard» is said once a later message has
  reached it, only a read with `x-realtime-read` counts as read again, and what could not be judged is a failure of the walk.
- The first role of `roles` opens all pages, the others those without parameters. Notes are no findings: no row on the stand for a named table (seed one), a
  table named and never read. Not seen: the first row of its kind, reads past postgres.js, a page no link leads to (`params` names it).

## Without the package

A caller in another language needs its key and `POST <gate>/v1/<call>`. The circles are those above; the gate puts them into the area of the portal whose key
came. An id is a string. `Content-Type` is not looked at.

```sh
# A message to circles: `t` the topic, `d` its data, up to 4 KB together. A repeat with the same `key` within five minutes is written once.
curl "$GATE/v1/publish" -H "Authorization: Bearer $KEY" -d '{"messages":[{"to":["user/17","group/moscow"],"frame":{"t":"orders","d":{"ids":["42"]}},"key":"order-42-paid"}]}'
# {"published":[{"offset":1,"epoch":"TYpw"}]}   for each message; false: not written, say it again with the same key
# A pass for a tab or a socket of your own: it hears these circles. `seconds`: up to 3600.
curl "$GATE/v1/token" -H "Authorization: Bearer $KEY" -d '{"user":"17","circles":["all","user/17","group/moscow"],"seconds":600}'
# {"token":"eyJ…"}
# Has the person a connection open?
curl "$GATE/v1/present" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# {"isPresent":false}
# The session has ended or the rights have changed: every connection of the person is closed with the code 3014 and comes back for a new pass.
curl "$GATE/v1/disconnect" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# {"ok":true}
```

Also `itemToken` (`{ user, circle: "item/claims/17", seconds }` → `{ token, channel }`, a pass to join one record), `positions` (`{ circles }` → where each
stands) and `move` (`{ user, join, leave }` → `{ ok: true }`).

A refusal is a status with `{ message }`. 401, 403, 404, 413, 422: the call is wrong, do not repeat it. 429: over the limits, nothing written, wait as
`retry-after` says. 5xx or silence: repeat with the same `key`; for `present` it is «not known», not «no».

The connection: any SDK of Centrifugo to `wss://<portal>/connection/websocket` with the pass. Messages are publications of the channels `all:<portal>` and
`<kind>:<portal>.<name>` with the frame `{ "t", "d", "n" }`, `n` being how many hear it; `t` of `@resync` means: read everything again.

## Limits

| What                                        | Limit                                                                  | Beyond it                            |
| ------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------ |
| A message (`t` and `d` as JSON)             | 4 KB                                                                   | `tell` logs and sends nothing; 413   |
| A circle after its kind; a topic            | 128 characters; 100, not starting with `@`                             | logged; 422                          |
| `key`                                       | 200 characters; once within 5 min                                      | 422                                  |
| A call of the gate                          | 100 messages, 1,000 circles, 1 MB                                      | 413                                  |
| A pass                                      | 200 circles (all of the person's), 1 s to 1 h                          | 413: the tab gets no pass            |
| The pass of a tab                           | 9–10 minutes                                                           | renewed by itself                    |
| `tell` holds the caller                     | 150 ms                                                                 | goes on in the background            |
| A call of the portal's server to the gate   | 2.5 s; `isPresent` and a pass 1 s                                      | owed; `undefined` at once from then  |
| Calls of a portal, per gate                 | 1,000 units a second, 5,000 at once ([units](realtime-gate.md#limits)) | 429: `tell` owed, tables to `all`    |
| History of a portal in Valkey, per gate     | 10 MiB of 5 minutes; all portals 40 MiB                                | 429: `tell` owed, tables to `all`    |
| History of a circle                         | 100 messages, 5 minutes; `item` none                                   | the screen is read again             |
| Connections                                 | 20 a person on a node, 5,000 a node                                    | refused                              |
| Ids in a message                            | 50 a circle                                                            | the message names no rows            |
| Rows of one statement, by the named columns | 200 different                                                          | no rows named, to `all`              |
| Rows, messages of one table in one pass     | 2,000; 200                                                             | «any row», to `all`; one without ids |
| Reads caused by messages, at once in a pod  | 3                                                                      | they wait in line                    |

## It does not renew itself

Look in this order, in the network tab of the browser: `GET /api/realtime/token`, the socket `/connection/websocket` (its first reply lists the circles joined,
`connect.subs`), the message after a change, the read with `x-realtime-read`. The server log names the rest.

| Symptom                                     | Check                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| no token request at all                     | is `provideRealtime` called, is the person signed in, did the page get its first answer                                                                                                   |
| the token answers 204                       | the server has no `REALTIME_GATE_URL` (log: «живых сообщений нет»)                                                                                                                        |
| the token answers 401, 503, 500             | no session; the gate is silent or refuses the key; more than 200 circles (log: «шлюз отказал»)                                                                                            |
| the socket fails                            | the ingress does not lead `/connection/` to Centrifugo, or its allowed origins miss the portal                                                                                            |
| no `group/…` among `subs`                   | `circles` does not name it for this person                                                                                                                                                |
| no message after a change                   | the table has a sentence, or the migrator step did not run (log: «об изменениях этих таблиц никто не услышит»); only noise or `updated_at` changed; log: `changes of tables are not told` |
| a message, but not for this person          | the circles of `watch` for the row against the person's `subs`                                                                                                                            |
| a message, no read                          | `meta.live` does not name its `t`; a `[table, id]` with another id; the tab is hidden; a mutation with `onMutate` runs                                                                    |
| an open record does not renew               | `useItem` is missing; its kind is not the table name; `items` refuses (403 on `POST /api/realtime/item`)                                                                                  |
| a read, old data                            | the endpoint answers from the memory of the pod (`onRows`), or reads a table the query does not name                                                                                      |
| late                                        | a crowd times an expensive read (**When it is read again** above), or `every`                                                                                                             |
| too often, or everybody at once             | rows told to `all`; the primary key not named; a column that should be `noise`; a table named that is not read; log: `the circles of … are not known`                                     |
| the former circles after a change of rights | `end` or `move` was not called                                                                                                                                                            |
| a `tell` that never arrives                 | log: «такого круга нет, или тема не названа в toAll», «больше 4096 байт», «шлюз живых сообщений не принял вызов»                                                                          |
