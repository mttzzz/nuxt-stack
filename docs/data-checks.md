# Questions to the data

`/checks` is a nightly database check. The project states once which rows must not be in the database; the package asks every night and reports only the new ones.
An error that does not crash but corrupts data will not reach Sentry by itself, yet it is in plain sight in the database from the first day. `drizzle-orm` is required; past answers
are stored in the `nuxt_stack_checks.answers` table, which the migrator creates.

```ts
// scripts/migrate-prod.ts
import { checksSchema } from '@mttzzz/nuxt-stack/checks/migrate'
import { migrate } from '@mttzzz/nuxt-stack/migrate'

await migrate({ steps: [checksSchema({ appRole: 'my_app' })] }) // appRole — only if the pods do not connect under the migrator's role
```

```ts
// server/checks.ts
import { type Checks, interruptedOperations } from '@mttzzz/nuxt-stack/checks'
import { sql } from 'drizzle-orm'

export default {
  'orders.empty': {
    says: 'заказ отправлен без единой позиции',
    find: sql`
      select id from orders o
      where sent_at is not null and not exists (select from order_lines l where l.order_id = o.id)`,
    except: { '1042': 'пробный, на него ссылается бухгалтерия' },
  },
  'files.no-preview': {
    says: 'фото без превью дольше часа',
    find: sql`select id from files where kind = 'photo' and preview_key is null and created_at < now() - interval '1 hour'`,
  },
  'operations.interrupted': interruptedOperations,
} satisfies Checks
```

```ts
// server/plugins/jobs.ts; queue — { ...SCHEDULE_TICK, expireInSeconds: 600 }, schedule — { cron: '20 2 * * *', missed: 'once' }
import { runChecks } from '@mttzzz/nuxt-stack/checks'

import checks from '../checks'
import { db } from '../utils/db'
import { jobs } from '../utils/jobs'

export default jobs.plugin(() => {
  void jobs.workSchedules({ 'checks.nightly': () => runChecks({ db, checks }) })
})
```

What a Sentry event arrives about:

| What happened                                                                       | Event                                                                                         |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| a row appeared or came back; on the first run — all of them                         | «заказ отправлен без единой позиции: новых 1, всего 4» and up to twenty `id` of the new ones  |
| a row is still there since last time, a row is gone                                 | —                                                                                             |
| there is no answer: an error in the query, the time ran out, more than 10 000 rows  | «orders.empty: ответа нет: column "sent_at" does not exist», once while the cause is the same |
| an exception is no longer needed: there is no such row among the violations anymore | a warning, once: a superfluous exception would hide the same breakage next time               |

Each piece of news gets its own issue: a fourth row does not get lost in the open issue of the three old ones. If the same rows come back, the former issue reopens. The result of a run
is stored in the job (`pgboss.job.output`) and as a line in the log: how many questions were asked, how many rows where, what has no answer.

- **`id` must be the row key, not an email or a name:** it goes to Sentry. The package does not read the other columns of the query, takes from a database error only the text without
  row values, and does not accept an `id` with a space or `@`. If the key is named differently — `select key as id`; if it is made of two columns, concatenate them:
  `order_id || ':' || user_id as id`.
- **A question must be about something that can never legitimately happen.** Filter out by age the rows that background work is still finishing (`created_at < now() - interval '1 hour'`), a whole legitimate case
  with a condition in `where`, a single row in `except` with a reason.
- The package asks in read-only mode: the database itself rejects a write inside a question. A question gets 10 seconds; to set your own deadline, use `deadlineMs`; it must be less than the client's
  query timeout (60 seconds). A broken or slow question does not hinder the others.
- The question's name is part of the data: the past answer is stored under it. Rename it and all its rows are new again.
- Two schedules with different lists do not interfere with each other; two servers running together will report a row once.
- `find` is a drizzle query: `sql` or a builder, `new QueryBuilder().select({ id: orders.id }).from(orders).where(…)`. The builder catches
  a renamed column through type checking, `sql` through the test below.
- Without pg-boss, call `runChecks` from your own schedule: it needs only the database and the questions. If the whole run fails, it throws.

## Check it yourself

```ts
// test/integration/checks.test.ts — every question can be asked of the current schema
import { askChecks } from '@mttzzz/nuxt-stack/checks'

test('на все вопросы есть ответ', async () => {
  const answers = await askChecks({ db, checks })
  expect(answers.filter(({ failure }) => failure !== undefined)).toEqual([])
})
```

`askChecks` only answers: it touches neither the database nor Sentry. The same from the terminal, on a copy of the data — start your list with that:

```sh
POSTGRES_URL=postgres://… nuxt-stack data-checks # server/checks.ts, your own file — as an argument; code 1 — not everything is clean
```

The command executes the file with the questions without Nuxt: use only `drizzle-orm` and the schema tables in it.

## Ready-made questions

Only about tables whose structure the package knows; the project asks about its own tables itself.

- `interruptedOperations` — a pod died in the middle of [`runOnce`](operations.md): the person was answered «неизвестно, выполнилось ли действие», and there is no one to check.
  The rows live for a day, so the question has to be asked every night.
- `bannedStillSignedIn({ sessions, users })` — Better Auth tables with the `admin` plugin: a banned user is still signed in under their own name or under someone else's.
  `banUser` does not end the "as" sign-ins; `endUser` from [`/sessions`](sessions.md) does that.

There is no need to ask about failed jobs: [`/jobs`](../README.md#jobs) reports them.
