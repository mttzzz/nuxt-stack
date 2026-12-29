# Live data — `/realtime`

With `stack.realtime` every query on a signed-in person's screen is read again when a row it is made of changes, whoever has changed it: a page, a job, a
migration, SQL by hand. The project says once per table who may hear of a row, and once per query which tables it is made of. The gate and Centrifugo are one for
all portals ([realtime-gate.md](realtime-gate.md)); this page is the portal's side.
What all this does and costs is seen in Grafana: [realtime-metrics.md](realtime-metrics.md).

## What people get

- Rows on the screen change by themselves, an open record and a counter too: at once after a quiet time, under a stream of changes as often as the server affords.
- A tab left for a while, a laptop that has slept show what they have missed without a reload. A notice rings once, and the title has the right number in every tab.
- Nothing depends on it: where live messages are off or the connection is down, every page works by its own rules, and no write fails because of them.
- The package never tells the person of a lost connection. `useRealtimeState()` speaks of the screen, not of the socket, for a quiet «данные на 14:02»: `is` is
  `'live'`, `'off'` (no live messages here, or not yet) or `'behind'` with `since` (for 3 s or more the connection is lost, or what was missed is still being read,
  or the page cannot read).
  A page that opens is `off` too until the first connection, half a second or more on a slow phone, and says `isStarting: true` beside it meanwhile, for ten seconds of the
  first attempt at most. A mark for «no live messages here» is drawn from `is === 'off' && !isStarting`, or it would flash at each opening.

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

| Variable            | Meaning                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `REALTIME_GATE_URL` | address of the gate inside the cluster. Without it nothing is sent, the pages work, and the log says so once                           |
| `REALTIME_GATE_KEY` | the key of this portal. An address without a key, or an address that is not one, stops the server from starting                        |
| (ingress)           | the portal's host leads `/connection/` to Centrifugo ([what the cluster gives](realtime-gate.md#what-a-portal-needs-from-the-cluster)) |

**The pod of the migrator needs both variables too,** and it often has a list of its own. In a deployment `realtimeSchema` stops without them, before the first migration: else the
rollout would be green and no page live. To roll out before the gate exists give both the address and the key it will have: the pages work as with a gate that is down.

**A portal that leaves a socket of its own:** tabs opened before that rollout lose it and hear nothing new until they are reloaded (`/version` offers it, a forgotten tab
reloads itself). Where that is too long, let the former socket live for one release more.

### 2. `server/realtime.ts`

Without this file the build fails. The topics, what a portal tells beside changed rows, are listed once, in a type both sides import:

```ts
// shared/types/realtime.ts
import type { Changed, Told } from '@mttzzz/nuxt-stack/realtime'

export interface Topics {
  import: Changed<{ percent: number }> // a mark: what is made of it is read again; its data are for `useRealtime`
  menu: Changed // a mark for everybody
  notice: Told<{ id: string; title: string }> // data that come to the tab by themselves: for the sound and the toast
}
```

```ts
// server/realtime.ts
import { allows } from '@mttzzz/nuxt-stack/access'
import { defineRealtime } from '@mttzzz/nuxt-stack/realtime'
import { eq } from 'drizzle-orm'

import type { Topics } from '#shared/types/realtime'
import { viewAllClaims } from '#shared/utils/abilities/claims'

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
    return allows(viewAllClaims, user) ? [...partners, 'group/staff'] : partners
  },
  // Who may hear an open record, `item/claims/<id>`; the kind is a table. `id` is as the tab has sent it: check the form of a `uuid`.
  items: {
    claims: async (user, id) => {
      const [claim] = await db.select({ managerId: claims.managerId }).from(claims).where(eq(claims.id, id))
      return allows(viewAllClaims, user) || claim?.managerId === user.id
    },
  },
  // Topics that may be told to `all`, and why. Their names stand in the second type argument too.
  toAll: { menu: 'the menu of everybody is built from it' },
})
```

In the graceful shutdown, before the pools: a `close` step `{ name: 'живые сообщения', close: () => realtime.idle(), timeoutMs: 5_000 }`.

### 3. The list of tables

Every table of the schema is in it: `watch(table, columns, circlesOf)`, or a sentence why nobody hears of it. A file of its own: the migrator imports it too.

```ts
// server/realtime-tables.ts
import { defineTables, watch, watchOf } from '@mttzzz/nuxt-stack/realtime/changes'

import { auditLog, claimFiles, claims, claimViews, members, notices, sessions } from './db/schema'

const claim = watch(
  claims,
  ['id', 'partnerId', 'managerId'],
  (row) => [`item/claims/${row.id}`, `group/partner-${row.partnerId}`, `user/${row.managerId}`, 'group/staff'],
  { noise: ['syncedAt'] },
)

export const tables = defineTables({
  claims: claim,
  // A file knows its claim and not the partner: whoever hears of the claim hears of it.
  claimFiles: watchOf(claimFiles, 'claimId', claim),
  claimViews: watch(claimViews, ['userId'], (row) => [`user/${row.userId}`]),
  members: watch(members, ['userId', 'partnerId'], (row) => [`user/${row.userId}`, `group/partner-${row.partnerId}`]),
  // The list of a person's notices and their count: a notice read on the phone goes out on the computer.
  notices: watch(notices, ['userId'], (row) => [`user/${row.userId}`]),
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

It installs, changes and removes the triggers by itself and says nothing when nothing has changed. It runs after all other steps, wherever it stands.

### 5. The tab

```ts
// app/plugins/realtime.client.ts
import { provideRealtime } from '@mttzzz/nuxt-stack/realtime/client'

import type { Topics } from '#shared/types/realtime'

export default defineNuxtPlugin(() => {
  const toast = useToast()
  provideRealtime<Topics>({
    // One handler for each `Told` topic, none for a `Changed` one.
    notice: {
      // In one tab of the browser: the system's notification where the page may show one, else a toast.
      ring: ({ title }) => {
        try {
          if (Notification.permission === 'granted') return new Notification(title)
        } catch {
          // Android Chrome throws here, and a tab on an iPhone has no `Notification` at all.
        }
        return toast.add({ title })
      },
    },
  })
})
```

Call it once, after the plugins of `provideAccess` and of vue-query (Nuxt runs plugins by file name). Then every query says what it is made of:

```ts
// app/queries/claims.ts
import { queryOptions } from '@tanstack/vue-query'

export const claimsQuery = queryOptions({
  queryKey: ['claims'],
  queryFn: ({ signal }) => $fetch('/api/claims', { signal }),
  meta: { live: ['claims', 'claimViews'] }, // every table the endpoint reads
})

export const claimQuery = (id: string) =>
  queryOptions({
    queryKey: ['claims', id],
    queryFn: ({ signal }) => $fetch(`/api/claims/${id}`, { signal }),
    meta: { live: [['claims', id], 'claimFiles'] }, // one row by its id, and a table
  })

export const noticesQuery = queryOptions({
  queryKey: ['notices'],
  queryFn: ({ signal }) => $fetch('/api/notices', { signal }),
  meta: { live: ['notices'] },
})

export const unreadQuery = queryOptions({
  queryKey: ['notices', 'unread'],
  queryFn: ({ signal }) => $fetch<{ unread: number }>('/api/notices/unread', { signal }),
  meta: { live: ['notices'] }, // a number is a query: two messages with numbers may arrive either way
})
```

A list of [`/tables`](tables.md#live-rows) is no query and says the same in its options: `useList({ …, live: ['claims', 'partners'] })`.

## Tables and circles: who hears what

A change or a message goes to **circles** of people; a tab hears the circles it is in.

| Circle             | Who hears                                                  | Who joins the tab          |
| ------------------ | ---------------------------------------------------------- | -------------------------- |
| `all`              | every tab of the portal                                    | the package                |
| `user/<id>`        | every tab of the person                                    | the package                |
| `session/<id>`     | the tabs of one sign-in (its id, never its token)          | the package                |
| `group/<name>`     | whoever `circles` names                                    | the server, with each pass |
| `item/<kind>/<id>` | whoever has the record open and is let in by `items[kind]` | the tab, `useItem`         |

- **A row told to nobody's circle is silently stale.** What `watch` names must be what `circles` hands out. The usual miss is the staff's list of everybody's
  records: it needs a circle of its own, `group/staff` above.
- **The narrowest circle:** `all` is for what is on everybody's screen and changes rarely (`watch` may answer `['all']` for a dictionary).
- **Build circles from ids, never from names people type** (latin letters, digits and `_ . ~ / -`, up to 128): «two words» gives no circle, so nobody hears of
  its rows, and the log says so; a slug `staff` is worse, its members join `group/staff`. A message carries ids, not rows: the read goes through your own checks
  ([pushes](#pushed-rows-pushedon) are the exception).
- **A connection keeps the circles of its pass**, so say [when rights change](#when-rights-change) and when sessions end. In an «enter as» visit the tab hears what
  the person seen hears, and does not count for `isPresent`.

### What a change says

The trigger writes the change in the transaction of the write, so nothing is lost with a pod or a gate that is down. A table has one word: the export name of
the drizzle table, the key in `defineTables` and the name in `meta.live`.

- `circlesOf` is a plain function of its row. It gets the named columns alone, as they were and as they are, so a row that moves from one partner to another tells
  both. Dates, lists and custom types cannot be named; `bigint` in `bigint` mode comes as text. If it throws, everybody is told.
- **A child row that does not know whom it concerns:** `watchOf(table, key, owner)` tells it to the circles of the row whose primary key stands in its column `key`. `owner`
  is the `watch` that the owner's table has in the list, or one of its own: `watchOf(clients, 'designerId', watch(designers, ['partnerId'], …))`. What the child holds
  itself needs no `watchOf`.
  - Handed to another owner, it tells both. The messages name the child's own id, so `['claimFiles', id]` sleeps through the others; `noise` and `days` in the fourth
    argument are the child's.
  - **In doubt everybody hears,** without the row's id: the key is empty, the owner is gone, or a cascade has just taken him. Where rows without an owner are usual, each
    change of one has everybody read who names the table (the log: `everybody is told of …`, `owner`). If no page shows such a row, say `{ unowned: 'nobody' }`: a file
    of a form that has not been saved yet.
  - **A change of the owner says nothing of his children.** A designer goes to another partner: his clients have not changed, and only `designers` is told. So a page that
    chooses clients by the partner names both tables, as it reads both, and the owner's table is watched too.
  - **One of several owners:** a file belongs to a claim or, before the claim is sent, to a draft. Name the owners by their keys, and the first key that is set decides:

    ```ts
    claimFiles: watchOf(claimFiles, { claimId: claim, draftId: draft }, { noise: ['checkedAt'] }),
    ```

    When the draft becomes a claim (`draftId` emptied, `claimId` set in one update), the circles of both hear. A key that is set decides also when its owner is gone:
    the next one is not asked, and everybody hears. While a rollout changes one owner into several, pods and triggers of different lists tell everybody (`column`).
    Each further owner costs some 0.01 ms for one row and 10 ms for an update of 5,000.

  - An open record of the child itself, `item/claimFiles/<id>`, is not told of: whoever has it open has to be in a circle of the owner.
  - The trigger looks the owner up by his primary key: 0.07 ms more than `watch` for one row, some 5 ms more for an update of 5,000.
- **Name the primary key, or leave it out on purpose.** With it a message names the rows (up to 50 a circle, up to 4 KB), and a page of one record does not read
  again for another. Without it every page of the group reads again.
  Everybody in the circle gets the ids, so an id must not open the thing by itself: where it is the name of a file anybody may fetch, leave it out for a wide circle.
  An update that changes nothing says nothing; `updated_at` is noise by itself, and `noise` adds columns nobody looks at.
  `days` names the column of a row's day, for [pages of a month](#queries-name-their-tables).
- A write does not fail because of the log, and other roles need no rights on it. Not seen: a write straight into a partition or with
  `session_replication_role = replica`. Read live queries from the primary: a replica behind it gives the old row, and the tab keeps it.
- At least once. After a failover of the database, or ten minutes with nobody reading the log or a silent gate, everybody reads again. A dropped column makes every
  change «any row» until the migrator step has run.
- **Rows a pod keeps in memory:** `realtime.onRows('claims', (ids) => …)` on every pod, without `ids` when any row may have changed (so at the start). A read
  caused by a change waits for it; before another answer that must not be old, `await realtime.caughtUp()`. The handler runs
  outside of any request, whoever waits for it.
- **A table of another application** in the same database, whose owner is another role, is watched as any other. The owner gives the migrator's role the right:
  `grant trigger on orders to my_portal` (and `grant usage on schema …` where it is not `public`); without it the step stops and names the grant.
  For each owner in a `watchOf` it is `grant select` on his key and the named columns, no more.
  - For the owner: `TRIGGER` lets the portal run code of its own **with the rights of whoever writes** to that table. Give it only to a portal you trust so far.
  - What the package installs is `security definer`: it runs with the rights of the portal's migrator, sees the changed rows alone, and the owner's programs need no
    right on its schema. Their writes do not fail because of it.
  - Given up, it is let go with the same right, or without it if it has been taken away since. That application has no `stack.realtime` of its own
    ([one for a database](#not-promised)).
- A table given up stays in the list with a sentence (or `drop function nuxt_stack_realtime."claims" cascade`); the whole part goes by `drop schema … cascade`.
- **The package's own parts.** `/voice` and `/telegram/link` are live once the portal has `stack.realtime` and the migrator has the step: not in `defineTables` or
  `circles`, and their `changed` is not needed. What `people` and `audiences` of `defineVoice` ask is the portal's: name those tables in its `live`, as in
  `meta.live`. `/avatars` says nothing by itself: ``changed: (owner) => realtime.tell(`user/${owner}`, 'profile')``, with
  `profile: Changed` in `Topics`, or `realtime.end(owner)` where the menu takes the picture from the session: a topic does not renew that. A portal that watches no table of its own calls `realtimeSchema()` without `tables` and leaves `tables` and `db` out.

## When rights change

A tab hears the circles of the moment its pass was given, up to 10 minutes, with the ids and the data of a `Told` they bring: a watched table of rights changes what
screens show, not who hears them. So the code that changes a right or ends a session says so, after the commit:

- **The person moves** (another office, role, partner): `realtime.move(id, { join: ['group/partner-7'], leave: ['group/partner-3'] })`, without a break.
  `leave: ['item/claims/17']` takes an open record away. After any `leave` the person's tabs read all their live queries again at once.
- **Anything else:** `realtime.end(id)` closes the person's connections; they come back with a new pass if there is a session, read past Better Auth's `cookieCache`.
- **Where sessions end, call `end`:** `onEnded: ({ userId, sessions }) => realtime.end([userId, ...sessions.map((one) => one.userId)])` of `createSessions`, and
  Better Auth's `databaseHooks.session.delete.after`. That hook passes over a visit (`if (!session.impersonatedBy)`): leaving it deletes the visit before the
  administrator has his own cookie back, and a tab told in between would ask for a session that is gone and could lose that cookie.

**The session of the tab is read again too,** without a word of the portal: after `move` and `end`, when messages were lost, and when the pass says that the server knows another person or
other rights than the tab. When something in its `user` has changed (`updatedAt` does not count), everything live on the screen is read once more, at once, whatever its `every`. On a page where nothing has happened it costs
no request. So a tab that signs out or enters as somebody learns of the new person before it has left: a watch of your own on `user.id` that reloads the page has to keep
silent while the tab itself changes the person.

A right changed while a tab is connecting is not lost either: the server reads the rights again when they have just changed, and a tab that finds a message to the person between its pass and
its joining takes a new pass. This needs a gate of this version; with a former one the tab does without it.

[Pushes](#pushed-rows-pushedon) bring rows too, and after a right is lost they are heard for:

| What has happened                                                   | Rows still heard for                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------ |
| `move` out of the circle of the `scope`, or `end`                   | under 0.3 s                                            |
| the same, with a pass for the channel on its way                    | up to 3 s after `move`, 6 s after `end`                |
| no call (a row of rights edited by hand), or the gate killed then   | up to 60 s: the tab asks for a new pass and is refused |
| no call, and the page altered so that it does not leave the channel | up to 97 s: Centrifugo cuts it off                     |

## Queries name their tables

| `meta.live`                                                | The query is read again after                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `['claims', 'partners']`                                   | any row of these tables that the tab hears of; a topic too                             |
| `[['claims', id]]`                                         | this row (the id is a string)                                                          |
| `[{ table: 'tasks', of: 'group/salon-88' }]`               | a row of the table the tab hears of through this circle, or one of a list; a topic too |
| `[{ table: 'tasks', days: ['2026-12-01', '2026-12-31'] }]` | a row of these days, the last one included; `of` may stand beside                      |
| `'changes with a release'`                                 | never: a sentence says why the query is not live                                       |
| with `every: 300` beside                                   | the same, but not more often than once in 300 s                                        |
| with `outside: 'the balance is asked of the bank'` beside  | the same, and by the project's own `staleTime` and `refetchOnReturn`                   |
| with `until: (data: Day) => data.endsAt` beside            | the same, and at the moment up to which this answer holds                              |
| with `isSeenHidden: true` beside                           | the same, in a tab out of sight too: a number in its title                             |

- **Name every table the endpoint reads**: joins, relations of `db.query`, permission checks, the tables of a view. What is not named stays old on the screen:
  while the connection is on and nothing was missed, a live query is read for no other reason. Only data older than ten minutes are asked for anew on return to the
  tab or when the page is opened again. Its `staleTime` and `refetchOnReturn` hold without a connection; `refetchOnMount: 'always'` and `staleTime: 'static'` stay.
- **A query with a sentence is not trusted and not kept from anything:** with the connection on too it is read by the project's own `staleTime` and `refetchOnReturn`,
  on a return to the tab as well. Whoever leaves `staleTime: Infinity` for the advised values looks through these queries: a feed whose older pages a person has loaded,
  the row under an open form. One that must stay as it is says so: `staleTime: Infinity`, and `refetchOnWindowFocus: ({ state }) => state.status === 'error'`.
- **A window that must read at every opening asks for it itself.** With `enabled: isOpen` and `staleTime: 0` it did; a live query is trusted, so it shows what it
  has. Where somebody decides by it for good (who gets the clients of a person who leaves), call `refetch({ cancelRefetch: false })` on opening and wait for the answer.
- `meta` written over shared options (`useQuery({ ...historyQuery, meta: { ownFailure: true } })`) takes `live` away in silence: spread the former one,
  `meta: { ...historyQuery.meta, ownFailure: true }`. The guard `liveQueries` finds it.
- **`outside` is for an answer that is also made of what no message comes of**: a bank, another program, a file. The tables are heard as ever, but the answer is
  not trusted for ten minutes: it is read again as without live messages.
- **`until` is for an answer that changes by the clock**: «today», «overdue», «left». At midnight no row changes and nobody tells, and `refetchInterval` beside `live` is
  what the guard `liveQueries` refuses. The function gets the answer, as `queryFn` gives it, and says up to which moment it holds: a `Date`, ms, an ISO string with its
  zone, or nothing. `until: (tasks: Task[]) => tasks.find((task) => !task.isOverdue)?.till` for a list in the order of its terms; the end of a day is best named by the server, which knows whose.
  - It is read again within some five seconds after that moment by the clock of the server: every tab of the portal has the same midnight. A hidden tab reads when it is shown (with `isSeenHidden` at the moment), one that has slept
    through it on return, a page opened again at once. The connection is not needed for it. `every` holds here too.
  - Name the next moment, not one that has passed (the term of a task already overdue): such an answer is read again once a minute.
- **A `GET` that writes a table it names wakes itself**: read, write, message, read. Let such a table say in `defineTables` why nobody hears of it, or move the write
  out of the `GET`. The inspection names such a page («страница будит сама себя»).
- **`of` is for a person in many circles on a page about one of them.** An operator is in 113 groups `group/salon-<id>` and looks at the calendar of one:
  `['tasks']` reads it again for a change in any of them, every 2 or 3 s; `{ table: 'tasks', of: 'group/salon-88' }` for those of its own, some ten an hour. A row that
  moves to another salon is told to both.
  - It is a promise: `watch` tells that circle of **every** row the answer is made of, or the page stays old in silence (the inspection finds it). A page over several
    circles names them all.
  - What goes to `all`, an open record and a loss concern it as ever. A circle the person is not in (a mistake, a right just taken away) counts as the plain name,
    and the log of the browser says so once.
  - Not worth it where the person is in one or two circles, or the page shows what comes through all of his: the plain name cannot be wrong.
- **`days` is for a page of one month (week, day) over all circles.** It hears of every task of the portal, and most are of other months: `{ table: 'tasks', days: [first, last] }`
  sleeps through them. The table says where the day of a row stands, `watch(tasks, […], …, { days: 'completeTill' })`, or its first and its last one,
  `{ days: ['from', 'to'] }`: a reservation is of every day between. A `date`, a `timestamp`, a `timestamptz`.
  - It is a promise, as `of` is: **every** row the answer is made of is of one of these days, as the page's person counts them. A page that shows what is overdue
    beside the month names the plain table. The inspection finds a row outside, the guard `liveQueries` a table whose `watch` has no `days`.
  - A row that goes to another day is told to both months. One without a day, a bulk that gave up its ids, everything without rows (`all`, a loss) and an open record
    have the page read.
  - No time zone is asked for: a moment counts for its day in UTC and for the two beside it, so a change on the 1st has the month before read too. A `date` is exact.
- **What is still too often for an overview gets an `every`:** `every: 5` half as many reads as without, and a person does not see the difference in a month.
- Copy a row into a form when it opens (`useEditForm`), never `v-model` on query data: the next read replaces it.

**When it is read again:** at once after a quiet time. Under a stream of changes a query rests between two reads as long as the pod says with each answer
(`Server-Timing: …, rest;dur=1005`): the largest of 100 ms, four times the price of the query and 0.67 ms for each of its readers; where nothing is shared, also
`readers × price / 3`. 1,500 people with one list read it once a second; 29 with a report of 1 s every 4 s, every 10 s when each runs it for himself.

- The wrappers of `/access` and `defineLiveRead` say the rest; after another handler it is half a second. Who has just written something or just come back does not
  wait. A hidden tab reads when shown. A read in flight is repeated after it. While a mutation with `onMutate` runs, nothing is read over what it shows.
- A caused read carries `x-realtime-read: 1` and goes past the browser's cache. A pod runs three at once, no more than one of them dearer than 200 ms; the rest
  wait in order, and an ordinary request never waits behind them. Only a `GET` of a signed-in person takes a place, until it is answered or its tab has gone, for
  30 s at most: after that the log names the route once («чтение для живой страницы не ответило»), and it has one place until it answers. The header goes on
  what `queryFn` sends at once: a request after an awaited one counts as ordinary. Every page of an infinite query has it. Pass `signal`.
- One that ends without an answer (`cancelQueries` in `onMutate`, a server that is down) is made again: after the mutation, or in half a minute.
- While the connection is off or on its way back, everything live on the screen is read again after each `useMutation` that has succeeded: nobody would tell the tab
  of its own write.

**Only what has changed travels.** A read of a live query names the state the tab has (`x-realtime-state`), and the server answers «the same» (204), the difference
or the whole. `queryFn` gets the whole answer as ever. This saves traffic, not the query.

- A `GET` under `defineProtectedEventHandler`, `defineAuthenticatedEventHandler` or `defineLiveRead` that returns a plain object or a list. A field that has not
  changed is not sent; of a list of objects only the new and changed rows, known by their content. A time in the answer (`generatedAt`) makes each a new one.
- Sent whole: a `Response`, a file, a stream, a status other than 200, an endpoint that sets `ETag`, `Last-Modified` or `Content-*` itself, an answer of over a
  million characters or one the pod has no hashes of: it keeps them, never rows, for an hour, and another pod has none.

**The first read.** A page read before the connection was there is read once more after it, at once when nothing is being read, unless the first read brings the positions of the
circles: answer with
`positions: await realtime.positions(event.context)`, asked **before** the data are read, and give them to `seedRealtime(data.positions)` in the tab.
The first page of a list brings them in its `extra`.

## One run for all who wait: `defineLiveRead`

A change that 1,500 tabs hear of is 1,500 equal reads. `defineLiveRead` answers them with one run of the query: whoever comes while it runs waits for the next one
with the others, so nobody gets an answer older than his question. Nothing is cached.

- **Worth it** where many read the same answer (the list of an office, a board), and for lists of one's own that a bulk write changes at once (`readMany`).
- **Not worth it** for what few look at (`defineProtectedEventHandler` has the rest and the difference too). Without a `scope` nothing is shared.

```ts
// server/api/claims/index.get.ts
import { allows } from '@mttzzz/nuxt-stack/access'
import { defineLiveRead, nameIn } from '@mttzzz/nuxt-stack/realtime/read'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import { viewAllClaims, viewClaims } from '#shared/utils/abilities/claims'

import { claims, claimViews } from '../../db/schema'
import { db } from '../../utils/db'

export default defineLiveRead({
  db,
  access: viewClaims, // an ability, or 'signed-in'
  query: z.object({ page: z.coerce.number().default(0) }), // of the address, the parameters of the path too
  scope: ({ user }) => (allows(viewAllClaims, user) ? 'group/staff' : `user/${user.id}`),
  read: async ({ db, scope, query }) => ({
    rows: await db
      .select({ id: claims.id, partnerId: claims.partnerId })
      .from(claims)
      .where(scope === 'group/staff' ? undefined : eq(claims.managerId, nameIn(scope)))
      .limit(50)
      .offset(50 * query.page),
  }),
  // What is personal: one statement for everybody who waits, then each gets his.
  own: async ({ db, people, shared }) => {
    const users = people.map(({ id }) => id)
    const ids = shared.rows.map(({ id }) => id)
    const where = and(inArray(claimViews.userId, users), inArray(claimViews.claimId, ids))
    const byUser = Map.groupBy(await db.select().from(claimViews).where(where), ({ userId }) => userId)
    return (user) => ({ seen: byUser.get(user.id)?.map(({ claimId }) => claimId) ?? [] })
  },
})
```

- **`scope` is whose answer it is:** all with the same one and the same address share a run. It is the circle that may see the rows, by default `user/<id>`, made
  of the session and the parameters alone (no `await`), and asked before the run and after it, so it may refuse too, with `authorize`.
- **`nameIn` gives all that stands after the kind:** of `user/17` it is `17`, of `group/office-7` it is `office-7`. The id alone is
  `idIn(scope, 'group/office-')`; a scope that does not begin so fails the read.
- **`read` does not get the person,** so an answer that depends on him does not compile: a right that changes what is shown belongs into `scope`. `own` adds fields
  beside the shared ones, never into the rows: the page joins them in `select`.
- **A run belongs to no request:** nothing kept of one (an `AsyncLocalStorage`, the person and the trace of Sentry) is there. An error that
  several people get is reported once, without a name.
- **`db` of a run is one snapshot, read only.** Helpers take it as a parameter. A write inside fails with the name of the route.

**Lists of one's own** take `readMany: ({ db, scopes, query }) => Map<scope, answer>` in place of `read` and `own`: up to a hundred scopes with one statement
(`inArray(claims.managerId, scopes.map((scope) => nameIn(scope)))`), and every scope asked for is in the map, with an empty answer if need be.

**Once in a portal, the sessions.** `getSession` is two or three statements for each reader, so sharing gains nothing until they are read together (guard
`liveReads`): two statements for all who wait, whatever they read. Sessions read so are not renewed: a read that a change has caused is no visit; the pass of the
connection renews them.

```ts
// server/plugins/session.ts
import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'
import { sessionsTogether } from '@mttzzz/nuxt-stack/better-auth'

import { auth } from '../utils/auth'
import { rightsOf } from '../utils/rights'

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  // The project's `customSession` for many at once; without one the second argument is not needed.
  readMany: sessionsTogether(auth, async (found) => {
    const rights = await rightsOf(found.map(({ user }) => user.id))
    return ({ user }) => ({ ...user, permissions: rights.get(user.id) ?? [] })
  }),
})
```

## Lists: `listRead`

A list of [`/lists`](lists.md) shares its runs with `listRead`: the options of `defineListHandler`, but its `scope` and `fetch` get `circle`, not the person.

```ts
// server/api/claims/feed.get.ts
import { allows } from '@mttzzz/nuxt-stack/access'
import { listRead } from '@mttzzz/nuxt-stack/lists'
import { defineLiveRead, nameIn } from '@mttzzz/nuxt-stack/realtime/read'
import { eq } from 'drizzle-orm'

import { viewAllClaims, viewClaims } from '#shared/utils/abilities/claims'

import { claims } from '../../db/schema'
import { db } from '../../utils/db'

export default defineLiveRead({
  db,
  access: viewClaims,
  scope: ({ user }) => (allows(viewAllClaims, user) ? 'group/staff' : `user/${user.id}`),
  ...listRead<typeof db>()({
    id: claims.id,
    sort: { id: { column: claims.id } },
    defaultSort: { sortBy: 'id', sortOrder: 'desc' },
    scope: ({ circle }) => (circle === 'group/staff' ? 'all' : eq(claims.managerId, nameIn(circle))),
    async fetch({ db, columns, where, orderBy, take, skip }) {
      const page = db
        .select({ ...columns, id: claims.id })
        .from(claims)
        .where(where())
      return {
        rows: await page
          .orderBy(...orderBy)
          .limit(take)
          .offset(skip),
      }
    },
  }),
})
```

## Pushed rows: `pushedOn`

**An option for one or two boards** that many people look at with the same rows; everything else keeps to reads. After a change the pod runs the query once and sends
its tabs the difference, and nobody reads. Measured with 1,500 tabs on one board and a change a second: the new row is on the screen in 0.19 s instead of 0.64 s
(median), the database has 0.4 connections busy instead of 2.7, and there are no reads instead of 1,300 a second. For groups of thirty the gain is smaller.

**The price: rows travel in messages,** so a right is cut as fast as the channel is left: in under 0.3 s by `move`, in up to 60 s when it is taken away without it
([When rights change](#when-rights-change)). At ten changes a second it also sends more than reading does: 11 MB a tab an hour against 7. **A portal whose rows are
personal or secret does not use it.**

```ts
// server/api/claims/board.get.ts
import { defineLiveRead } from '@mttzzz/nuxt-stack/realtime/read'
import { z } from 'zod'

import { viewAllClaims } from '#shared/utils/abilities/claims'

import { claims } from '../../db/schema'
import { db } from '../../utils/db'

export default defineLiveRead({
  db,
  access: viewAllClaims,
  query: z.object({ page: z.coerce.number().default(0) }),
  scope: () => 'group/staff' as const,
  pushedOn: ['claims'],
  read: async ({ db, query }) => ({
    rows: await db
      .select({ id: claims.id, partnerId: claims.partnerId })
      .from(claims)
      .orderBy(claims.id)
      .limit(50)
      .offset(50 * query.page),
  }),
})
```

- **`pushedOn` names the tables `read` asks,** as in `defineTables`, and `watch` of each names the circle of `scope` (or `all`): a change told to other circles alone
  is not pushed. A name that is not watched (a table with a sentence, a topic, a misspelt one) leaves the endpoint without pushes: guard `liveReads`.
- **The circle is the whole right:** the rows go to everybody in it. No `own` and no `readMany`, and a `scope` that looks at `query` fails the request. What is
  personal is a query of its own.
- **It happens** from ten people reading one query in a pod until fewer than five are left, never for a query dearer than 200 ms; a difference over 4 KB is read.
- **Messages of changes stay the truth.** A tab that hears of one and gets no push that has seen it reads by itself: after the pause between two pushes (0.1 s for a
  cheap query, 0.3 s with 1,500 readers) plus half a second and twice the price of the query (1.5 s beside the pause at most). So a dead pod, a silent gate or a lost
  push cost that wait.
- **The tab needs nothing:** the answer names the channel (`x-realtime-channel`), and a hidden tab leaves it.

## Notices, topics and unread counts

A changed row needs no `tell`: it is for a progress, a line of a chat, the sound of a notice. A `Changed` topic is a mark, the queries with it in `live` are read
again. A `Told` topic is the data themselves, for `apply` and `ring`: only what is written once, belongs to its reader and needs no order. A count is none of
these.

```ts
// server/utils/notify.ts
import type { Topics } from '#shared/types/realtime'

import realtime from '../realtime'

export async function notify(userId: string, notice: Topics['notice'], other: () => Promise<unknown>): Promise<void> {
  // The same `key` within five minutes is written once: a job run again, two pods with one task.
  await realtime.tell(`user/${userId}`, 'notice', notice, { key: notice.id })
  // Has the person a tab open? `undefined`: it cannot be known now.
  if ((await realtime.isPresent(userId)) !== true) await other()
}
```

- **After the commit, never inside `db.transaction`:** the tab reads at once and would get what was before.
- `tell` takes one circle or a list, never throws and holds the caller for 150 ms at most. What the gate has not taken is made up for when it is back: the circles
  read their screens again (the data of a `Told` are lost), a topic for `all` goes as it was. A script ends with `await realtime.idle()`.
- `all` is taken only with a topic of `toAll`. A topic is never named like a table. The data of a topic only grow: an old tab passes over what it does not know.
- A `Told` topic has `apply`, `ring` or both. `apply` runs once for each message, in every tab that hears it: for data that go into queries
  with no request. `ring` runs once in a browser for each, in the tab seen last if it can: a sound, a `Notification`, a toast. A message to an open record alone
  (`item/…`) rings in each tab that has it open.
- **A system notification needs permission,** asked from a click of the person (`Notification.requestPermission()`). On a phone a real one is shown by a service
  worker (`showNotification`), on an iPhone only for a site on the Home Screen: the package brings neither a worker nor Web Push.
- **The number in the title:** `useUnread(useQuery({ ...unreadQuery, select: ({ unread }) => unread }))`, the newest number any tab of the browser knows. A tab
  out of sight reads nothing, so where all of them are, the number stands still: `isSeenHidden: true` beside `live` has it read there too, by the tab that keeps
  the connection. For one small number, not for a list.

## The answer of a model: streams

What a model writes goes to whoever watches it frame by frame, over the same connection, and survives a rollout, a lost network and a dead node. The gate gives streams to a
portal by name ([`GATE_STREAMS`](realtime-gate.md#streams)). A stream is no circle and no live query: `tell`, `watch`, `positions` and `meta.live` do not know it, and nothing is
read again because of it. The portal keeps a **snapshot** of its own: what of the answer is in its database, with the position of the last frame in it.

```ts
// server/utils/answer.ts
import type { Position } from '@mttzzz/nuxt-stack/realtime'

import realtime from '../realtime'

export interface Batch {
  text: string
  isLast?: boolean
}

/** The next frame; when the one before has its answer. The position goes into the snapshot together with what the frame has brought. */
export async function sendBatch(id: string, attempt: number, n: number, batch: Batch): Promise<Position | undefined> {
  const seq = attempt * 1_000_000 + n
  const told = await realtime.stream(`answer-${id}`, batch, { key: `${attempt}/${n}`, seq, patience: 1_000 })
  return told.is === 'written' ? told.position : undefined
}
```

| `is`      | What has happened                                                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `written` | with the `position` of exactly this frame; said again by its key, that of the first                                                                                                                                               |
| `lost`    | no answer in time (it may have been written after all), no room now, or dropped, because a newer one stands already. Nobody says it again: go on, the snapshot heals the hole. A gate that is down for a while answers so at once |
| `off`     | there are no streams here: no gate, a gate of a version before them, or one that has not given them to this portal. The tabs live by the snapshot                                                                                 |
| `refused` | a defect: a name or a key that is none, over 256 KB. In the log once a stream                                                                                                                                                     |

- Any data are a frame, `{}` too: a snapshot can be cut at a frame of its own. 256 KB are the bytes of the data as JSON. Several pieces go in one frame, some ten frames a second.
- **`seq` grows with every frame**, an empty one too, and over the attempts of the producer. A frame that was given up and comes late, or one of a producer that has been
  replaced, never stands after a newer one. Without it a frame has a key in Valkey for five minutes, which costs more than its text.
- **`key` is the name of this very frame**, another one in each attempt: a producer that counts from 1 again hears `lost`, and not the positions of the former attempt. A `seq`
  without a `key` is taken for the same frame whenever it comes again.
- `patience` is how long the answer is waited for, 2.5 s by default, over 150 ms. From 1 s on a node that hangs costs no frame: a second attempt goes beside the first.

```ts
// server/api/answers/[id]/pass.get.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { and, eq } from 'drizzle-orm'
import { createError, getRouterParam } from 'nitro/h3'

import { claims } from '../../../db/schema'
import realtime from '../../../realtime'
import { db } from '../../../utils/db'

export default defineAuthenticatedEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const { user } = event.context
  // The right is asked here, at each renewal too: nobody else asks for it.
  if ((await db.$count(claims, and(eq(claims.id, id), eq(claims.managerId, user.id)))) === 0) return {}
  const pass = await realtime.streamPass(user.id, `answer-${id}`)
  // The tab asks again.
  if (pass.is === 'lost') throw createError({ status: 503 })
  return pass.is === 'given' ? { token: pass.token } : {}
})
```

```ts
// app/utils/follow-answer.ts
import { joinStream, type Position } from '@mttzzz/nuxt-stack/realtime/client'

interface Snapshot {
  text: string
  position: Position
  isOver: boolean
}

/** Shows the snapshot and what comes after it; again, when the history does not reach back to it. Returns how to stop. */
export async function followAnswer(id: string, show: (text: string) => void): Promise<() => void> {
  const snapshot = await $fetch<Snapshot>(`/api/answers/${id}`)
  let { text } = snapshot
  show(text)
  // It is all there, and the stream forgets its numbers in an hour.
  if (snapshot.isOver) return () => {}
  let again: Promise<() => void> | undefined
  const leave = joinStream<{ text: string }>(`answer-${id}`, {
    since: snapshot.position,
    getToken: async () => (await $fetch<{ token?: string }>(`/api/answers/${id}/pass`)).token,
    joined: ({ recovered }) => {
      if (!recovered) again = followAnswer(id, show)
    },
    frame: (batch) => show((text += batch.text)),
  })
  return () => {
    leave()
    void again?.then((stop) => stop())
  }
}
```

- **`since` is where the snapshot stands:** the frames after it come, each once and in order, whatever was written between the two. `{ offset: 0, epoch: '' }` is before the first.
- **An answer that is over is not joined:** the snapshot has all of it. An hour after its last frame, or when Valkey was emptied, no position of it fits any more.
- **`joined` comes at the start and after each break.** `recovered: false`: the history does not reach back, more than 500 frames or ten minutes ago, or it was
  [given up for room](realtime-gate.md#streams). The frames go on after `position`, with a hole before them: read the snapshot and join again. A snapshot that stands at the last
  frame gets `true`. Joined again and again from the same place, the tab waits before each joining, up to half a minute: until the snapshot moves on.
- `recovered: true` from `{ offset: 0, epoch: '' }` says nothing of frames that Valkey itself has lost: that place fits every history. Only your own numbers show such a hole.
- A frame that was `lost` leaves no hole in the offsets: number the data themselves, as you need for your own snapshot anyway.
- `left` says why nothing more comes: `refused` (`getToken` gave nothing, or the server took the tab off), `off` (Centrifugo has no streams yet), `taken` (the same stream was joined again in this tab: one joining of
  a stream a tab), `closed` (another person). After `leave()` it says nothing. The stream itself has no end: the last frame says so in its data, and the tab leaves.
- **A tab with a stream stays connected out of sight**, whichever tab has the place of the browser, and does not take the place: a notice rings once. Until it leaves, two hours at
  most. Frozen by the browser, it comes back by the history.
- A pass lives for some ten minutes and renews itself without a break; who loses the right hears the rest of that time: `realtime.move` does not
  take a stream away. `realtime.end(id)` has the tab connect anew, and it asks your endpoint for a pass again. In an «enter as» visit give the id of the person seen
  (`event.context.user.id`): the visitor reads, and does not count for `isPresent`.
- Joining opens a connection that was closed for good, at once. For the time without one (`useRealtimeState()` is `behind` or `off`) read the snapshot now and then.

## Opened records

`useItem(() => `claims/${id}`)` joins the circle of the record while the component lives, if `items.claims` lets the person in. The kind is the table: a query that
names the row, `['claims', id]`, is read again on joining, since the circle keeps no history. What is not a query (a progress, a mark, a sound) is heard by
`useRealtime<Topics>({ import: ({ percent }) => … })` while the component lives; send no requests from it: a thousand tabs hear a message at one moment.

## The connection

- `provideRealtime` stands on every page and weighs 1.4 KB there. All the rest, the SDK (`centrifuge`) with it, is one file that comes when the page has the answers it has asked
  for and the tab is idle, three seconds after the first screen at the latest, and only for a signed-in person: usually half a second after the opening, and no weight of the first
  screen; a guest never gets it. What the page has read by then is known to it. If it does not come (a rollout, a lost network), the page lives by its own rules, one's own writes
  are read again all the same, and it is asked for again every half a minute. A WebSocket, or `http_stream` or `sse` where the network lets no socket through.
  It pings every 15 s; 20 s of silence, or a return after a sleep or to another network, is checked, and what was missed comes by itself. A connection closed for
  good goes to Sentry once and is tried again when the person comes back, five minutes later at the earliest. Also: `useRealtimeClient()`, `reviveRealtime()`
  (never `setToken('')`), `realtimeSteps()`, and `provideRealtime(handlers, { url })` for a page of another host.
- A session that is not in a cookie: `provideRealtime(handlers, { headers: () => ({ authorization: … }) })`. They stand beside every request for a pass, asked anew
  each time; the reads carry those of the project as they are.
- **One connection a browser.** A tab out of sight lets its own go after a minute, the tab seen last keeps it; two windows side by side have one each. Where the
  portal may show notifications, a hidden tab takes over when the holder is closed; a person whose tabs have all let go is not `isPresent`.

## Bulk writes

- An import or a sync is told to whom it concerns, nothing is declared for it. A statement that touches more than 200 rows gives up the ids and keeps the circles:
  ten thousand rows of forty partners go to those forty groups, and `item/claims/<id>` becomes `item/claims/*`, whoever has one open. Circles that need the id itself
  (`user/<id>` of a table of people) keep it, up to 2,000.
- Above 2,000 different values or circles in one pass, `all`, and the log names the table. The reader tells 800 circles a second: the next bulk waits a little.
- **Rows deleted and inserted again are new rows,** equal or not: delete what is gone and `insert … on conflict do update … where` it is distinct.
  Old rows erased by an order (`lt`, `lte`, `gt`, `gte`, `between`, alone or inside `and`) beside a new one are none of this, and the guard passes them over.
- A stamp of a program (`synced_at`, `*_checked_at`, `*_seen_at`) on a watched table is `noise`, or every sync tells of every row. The guard `liveTables` goes red
  on both; `shown: { 'claims.syncedAt': 'where it is seen' }` and `rewritten: { items: 'why' }` in its options let one be.

## Tests and `nuxt dev`

- Without `REALTIME_GATE_URL` (unit tests, a build) every call is silent, `isPresent` is `undefined`; mistakes in circles, topics and sizes are still logged.
  `nuxt dev` has no gate either: [to have one](realtime-gate.md#tests-and-nuxt-dev), start the real one beside the dev server.
- The test stand (`defineTestStack`) of a portal with `server/realtime.ts` has the real Centrifugo and gate (linux x64), so **e2e tests get real live messages:**
  a page may be read again after a write of the test itself.
- **`await settled(db)` after a test has made its people and rights** (`/test/realtime`; `db`: a drizzle instance on the database of the stand). The server tells 800
  circles a second and counts 200 for a message to everybody, so without it the change under test may be told ten seconds later. With it the log is told at once, and it
  resolves when the gate has taken everything committed before the call. For tests alone.
- **A test that waits for a change right after the page has opened may see the read the page makes once connected, not a message:** two changes one after another, each
  waited for, prove both.
- **Tests with live messages belong outside the parallel crowd,** also with `settled(db)`: run them on their own (`--grep @serial`).
- **A re-read may answer 204 or a difference.** A test that takes the body of such a request (`waitForResponse`, `route.fetch`) looks at `x-realtime-state` first,
  or at the page.
- **A test that is not about live messages turns them off for its page:** `page.route('**/api/realtime/token', (route) => route.fulfill({ status: 204 }))`. It needs that if
  it counts requests, fails a read once and presses «Повторить», or fails the next page of a list: the read after connecting, or a row a neighbouring test has written, comes in between.
- A read that has to fail before the eyes of a test: `await settled(db)`, open the page, answer the route with 500 and change a row. A return to the tab (`visibilitychange`) reads
  nothing while the connection is on.
- A dispute over a field: type first, then change the row. A colleague's value written before the typing is in the field already.
- Guards: `liveQueries`, `liveTables`, `liveReads`. One change costs one read for each query and each list that names the table: count the requests with `x-realtime-read`.

## What the inspection finds

`nuxt-stack inspect` ([inspect.md](inspect.md)) ends by proving what `meta.live` says, by what each `GET /api/**` asks of the database, by rows it touches and by
what the tab hears. Nothing is written for it; `--quick` skips it.

| Finding                                       | Meaning                                                                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «чтение не живое»                             | a query on the screen has no `meta.live`, or a list (`useList/…`) no `live`: neither tables nor a reason                                                      |
| «таблица не названа в live»                   | the endpoint reads a watched table (a join, a view, a sub-query, a function) that the query does not name                                                     |
| «живая страница читает таблицу без сообщений» | the endpoint of a live query reads a table that `defineTables` excuses with a sentence; the finding quotes it                                                 |
| «страница не узнаёт об изменении»             | a changed row changes the answer to the person, and their tab was not told: the circles of `watch` miss them, or `of` names another circle, `days` other days |
| «страница услышала, но не перечитала»         | the message came, and the query neither marked its data stale nor was read because of a message                                                               |
| «страница будит сама себя»                    | the `GET` of a live query writes a table the query names, and its own message has it read again, for ever                                                     |
| «вкладка не слушает живые сообщения»          | `provideRealtime` is called on no page                                                                                                                        |

A changed row may be a right of the person himself: a refusal (401, 403) is then another answer, `realtime.move` or `realtime.end` called by an `onRows`
counts as heard, and the page is opened again when the row is back. A table that could not be judged is named with the reason, the others of its page are proven.
What reads the session is no part of an answer; a handler that asks Better Auth by itself does it for its answer: call `readSession` of `/access/server`.
Views count, and a killed inspection leaves no change behind. A busy machine makes it slower, not blinder: what could not be judged fails the run. Not seen: the first row of its kind, reads past postgres.js, SQL built with `execute` in a function.

## Limits

| What                                             | Limit                                                   | Beyond it                             |
| ------------------------------------------------ | ------------------------------------------------------- | ------------------------------------- |
| A message (`t` and `d` as JSON)                  | 4 KB                                                    | `tell` logs and sends nothing; 413    |
| A circle after its kind; a topic; a `key`        | 128 characters; 100; 200, once within 5 min             | logged; 422                           |
| A call of the gate                               | 100 messages, 1,000 circles, 1 MB                       | 413                                   |
| A frame of a stream; its history                 | 256 KB; 500 frames, 10 minutes, some 0.8 MB             | `refused`; `recovered: false`         |
| Circles of one person; connections               | 200; 20 a person on a node, 5,000 a node                | no pass: the tab is not live; refused |
| Waiting for the gate: `tell`; `isPresent`        | 150 ms of the request, 2.5 s in all; 1 s                | owed, sent later; `undefined`         |
| A portal's calls; history in Valkey (per gate)   | [1,000 units a second; 10 MiB](realtime-gate.md#limits) | 429: `tell` owed, tables to `all`     |
| History of a circle                              | 100 messages, 5 minutes; `item` none                    | the screen is read again              |
| Ids in a message; rows of a statement by id      | 50 a circle and 4 KB; 200                               | no ids; the circles stay              |
| Days in a message                                | 8 pieces, one from day to day                           | the nearest are joined                |
| Different values or circles of a pass; messages  | 2,000; 200 of one table                                 | to `all`; one without ids             |
| A run of `defineLiveRead`                        | 30 s; 100 scopes of `readMany`                          | 503; the next run                     |
| A place of a read that a change has caused       | 30 s; three in a pod                                    | the next one goes; one place a route  |
| An answer sent by difference; states a pod keeps | 300 to 1,000,000 characters; 5,000 for an hour          | the whole answer                      |

## Not promised

- **Order between `tell` calls.** Two of them may arrive either way. Send a state or a mark, not steps that make sense only in order.
- **Freshness to the second during a failover.** While Valkey or Postgres changes over, a screen that says `live` may be some seconds old. When Valkey has refused
  a call, the gate has everybody read again 2 s after it is back (`@resync`), once in 10 s at most.
- **History.** A tab away for longer than the history of a circle reads all its live queries again.
- **Delivery of data.** What a `Told` carries may be lost on the way: its queries must be readable from the server.
- **Two applications with `stack.realtime` on one database.** Each needs its own.

## It does not renew itself

In the network tab: the token request, the socket (`connect.subs` lists the circles), the message, the read with `x-realtime-read`; the server log names the rest.

| Symptom                             | Check                                                                                                                                                                                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| no token request, or it answers 204 | `provideRealtime` not called, nobody signed in, no first answer yet; 204: no `REALTIME_GATE_URL` (log: «живых сообщений нет»)                                                                                                                                  |
| the token answers 401, 503, 500     | no session; the gate is silent or refuses the key; more than 200 circles (log: «шлюз отказал»)                                                                                                                                                                 |
| the socket fails                    | the ingress does not lead `/connection/` to Centrifugo, or its allowed origins miss the portal                                                                                                                                                                 |
| no `group/…` among `subs`           | `circles` does not name it for this person; log: «такого круга нет»                                                                                                                                                                                            |
| no message after a change           | the table has a sentence, or no migrator step (log: «об изменениях этих таблиц никто не услышит»); only noise changed; log: `changes of tables are not told`                                                                                                   |
| a message, but not for this person  | the circles of `watch` for the row against the person's `subs` (old ones: `end` or `move`); log: `gives what is not a circle`                                                                                                                                  |
| a message, no read                  | `meta.live` does not name its `t`; a `[table, id]` with another id; the tab is hidden; a mutation with `onMutate` runs                                                                                                                                         |
| an open record does not renew       | `useItem` is missing; its kind is not the table name; `items` refuses (403 on `POST /api/realtime/item`)                                                                                                                                                       |
| a read, old data                    | the endpoint answers from the memory of the pod (`onRows`), reads a replica, or a table the query does not name                                                                                                                                                |
| late                                | a crowd and an expensive query (`rest` in `Server-Timing`), or `every`                                                                                                                                                                                         |
| too often, or everybody at once     | rows of `watchOf` without an owner; a person in many circles: `of`; a page of one month: `days`; the log: `everybody is told of`, `the circles of … are not known`; the primary key not named; a column that should be `noise`; a table named that is not read |
| a stream is not heard               | `off` from `realtime.stream`: `GATE_STREAMS` lacks the portal, or the gate is of a former version, or, as with `left('off')`, Centrifugo is without the `stream` of `centrifugo.json`; `left('refused')`: the pass endpoint gives no token                     |
| every read brings the whole         | no `x-realtime-state`: another wrapper or a header the endpoint sets; `whole` each time: a time in the answer, short rows, another pod                                                                                                                         |
