# Pulse of exchanges with external services

`/flows` notices that a job has run but the work was not done: the service returned an empty list, put an error into the body of a response with code 200, the token expired, and
the code exited early. There is no exception, so the queue is green and Sentry is silent. Here the code itself names the outcome of every exchange, the counters accumulate in the
`nuxt_stack_flows.flows` table of the project's database, and the alert is raised by a monitoring rule that reads it. `drizzle-orm` is required; the migrator creates the table.

```ts
// server/flows.ts — the list is read by both the application and the migrator
import type { FlowList } from '@mttzzz/nuxt-stack/flows'

export const flowList = {
  'bank.statement': { title: 'Выписка банка', kind: 'schedule', everySeconds: 300 },
  'shop.orders': { title: 'Заказы из магазина', kind: 'people' },
  'geo.country': { title: 'Страна по адресу', kind: 'rare' },
} as const satisfies FlowList
```

```ts
// scripts/migrate-prod.ts
import { flowsSchema } from '@mttzzz/nuxt-stack/flows/migrate'
import { migrate } from '@mttzzz/nuxt-stack/migrate'

import { flowList } from '../server/flows.ts'

await migrate({ steps: [flowsSchema({ flows: flowList, appRole: 'my_app' })] }) // appRole — only if the pods do not connect under the migrator's role
```

```ts
// server/utils/flows.ts
import { createFlows } from '@mttzzz/nuxt-stack/flows'

import { flowList } from '../flows'
import { db } from './db'

export const flows = createFlows({ db, flows: flowList })
```

Then, where the exchange happens:

```ts
import { done, skipped } from '@mttzzz/nuxt-stack/flows'

import { flows } from '../utils/flows'

const rows = await flows.run('bank.statement', async () => {
  if (!token) return skipped('нет токена')
  const rows = await readStatement(token)
  await save(rows)
  return done(rows.length, rows) // `run` will return `rows`
})

await flows.record('shop.orders', done(orders.length)) // the exchange has already happened: a webhook, someone else's job
```

| The work returned           | Recorded                | What it means                                                                          |
| --------------------------- | ----------------------- | -------------------------------------------------------------------------------------- |
| `done(n)`                   | `done` + 1, `items` + n | the exchange went through, `n` — how much NEW came or left                             |
| `done(0)`                   | `empty` + 1             | went through, nothing new: this is a success too                                       |
| `refused('…')` or exception | `refused` + 1, reason   | the service refused, or its response is unusable                                       |
| `skipped('…')`              | `skipped` + 1, reason   | it never got to the service. Not a success: otherwise a forgotten token goes unnoticed |
| `AbortError`                | nothing                 | a rollout stopped the attempt, the next one will tell                                  |

- Work that does not name an outcome will not compile. Code 200 is not yet `done`: if the error is in the body, return `refused`. `done(undefined)` and `done(NaN)`
  count as a refusal: this is what a field renamed by the service looks like.
- The exception reaches the caller as the same object, and the job fails and is retried as before.
- Set the request deadline with `AbortSignal.timeout`: its `TimeoutError` is a refusal. Your own `abort()` on a timer cannot be told apart from a rollout. In the same way pg-boss
  cuts off a job that did not finish within `expireInSeconds`: it will not get into the pulse, only the failed jobs alert will show it. Keep the request deadline
  shorter.
- The pulse does not get in the way of the work. If the database is silent, `run` waits for the write no longer than a second, and the write arrives later; if it was not written, there is a log line once a day per
  reason. A forgotten migrator step also produces a Sentry event, which names `flowsSchema`.
- Keep exactly one list per database. A rollout adds new streams and deletes those not in the list, along with their counters; a renamed stream is a removed one and a new one.

## Which kind to choose

| Kind       | What counts as silence for the rule                                                                               | Who it suits                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `schedule` | three intervals (`everySeconds`) in a row without success, including when the job is no longer being started      | a scheduled exchange: statement, rates, reconciliation |
| `people`   | `items` far below the usual for these hours, while the project's other `people` streams are normal: not a day off | people start the exchange: orders, calls, webhooks     |
| `rare`     | nothing; the share of refusals is visible, as for the others                                                      | an occasional exchange: country by address, chat       |

`people` is for a stream that brings at least 5 items a week; for less, use `rare`. The volume determines how soon the alert comes: from a hundred a day — hours, from
thirty — a couple of days, less — almost a week. Neighbors are counted within one database: a single `people` stream has nothing to be compared with, and it will be reported after about
five days. The project's code has no thresholds, they are in the rule itself.

In `done(n)`, a `schedule` stream must report how many items came, not 1 per run: this number shows that a list which was always full has become empty.

## Recipes

**One job feeds several streams.** Declare the exchange itself as a `schedule` stream: refusal and silence are visible in it. Declare what it brings as separate streams: you can also see
that refunds keep coming while orders have disappeared.

```ts
const report = await flows.run('shop.report', async () => {
  const report = await readShop()
  return done(report.orders.length + report.refunds.length, report)
})
await flows.record('shop.orders', done(report.orders.length))
await flows.record('shop.refunds', done(report.refunds.length))
```

**Waiting for a response:** an email was handed off — was it delivered; an invoice was issued — was it paid. There is no separate kind for this: write a scheduled job that counts the unanswered ones in
the project's table.

```ts
await flows.run('mail.delivery', async () => {
  const { late, delivered } = await countLetters()
  return late > 0 ? refused(`писем без ответа дольше часа: ${late}`) : done(delivered)
})
```

**Planned pause** goes into `everySeconds`. If the exchange stands idle for 12 hours at night, three intervals must be longer than that: `5 * 3600`, however often it runs during the day. If you do not want
to wait long for the alert, do not stop the job: a nightly `done(0)` is a success too.

**Several accounts per run.** Whether a refusal of one is a refusal or not is decided by the code:

```ts
await flows.run('bank.statement', async () => {
  const results = await Promise.allSettled(accounts.map(readAccount))
  const read = results.filter((result) => result.status === 'fulfilled')
  if (read.length < accounts.length) return refused(`прочитано счетов: ${read.length} из ${accounts.length}`)
  return done(read.flatMap(({ value }) => value).length)
})
```

If the accounts are known in advance, give each its own stream: you will see which one went silent.

**Another language** writes to the same table with a single query. Declare the stream in the same list: the migrator creates the row. Do not write inside your own transaction:
the row stays locked until the transaction ends, and the other writers wait.

```sql
update nuxt_stack_flows.flows set done = done + 1, items = items + 12, last_success_at = now() where name = 'shop.orders';
update nuxt_stack_flows.flows set empty = empty + 1, last_success_at = now() where name = 'shop.orders';
update nuxt_stack_flows.flows set refused = refused + 1, last_failure_at = now(), last_reason = 'магазин ответил 403' where name = 'shop.orders';
-- did not go to the service — same as a refusal, but into `skipped`
```

## Reason

The latest reason is kept in `last_reason` and does not leave the project's database: the rule reads only counters and times. What remains of an exception is the first line
of the root `cause` up to the first `{` or tag, no longer than 200 characters, without the secrets that the package cuts out of the log, and only the host of an address: the response body,
SQL and a key in the path do not get there. The same applies to your own text, but the package will not recognize a name, a phone number, an email address, an account number or a secret without a telltale name:
do not write them. «Банк ответил 403», not «403 для Анны Ивановой».

## What is not here

- Queues: failed, stuck and not-picked-up jobs are seen by the pg-boss alerts.
- Events: an exception reaches Sentry as before, but `refused` and `skipped` do not. If you need an event, add `logger.error` next to it.
- History: the counters only grow, monitoring breaks them down by hour.
