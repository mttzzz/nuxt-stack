# Вопросы к данным

`/checks` — ночная сверка базы. Проект один раз называет, каких строк в ней быть не должно, пакет каждую ночь спрашивает и сообщает только о новых.
Ошибка, которая не падает, а портит данные, в Sentry сама не придёт, а в базе лежит на виду с первого дня. Нужен `drizzle-orm`; прошлые ответы
хранит таблица `nuxt_stack_checks.answers`, её ставит мигратор.

```ts
// scripts/migrate-prod.ts
import { checksSchema } from '@mttzzz/nuxt-stack/checks/migrate'
import { migrate } from '@mttzzz/nuxt-stack/migrate'

await migrate({ steps: [checksSchema({ appRole: 'my_app' })] }) // appRole — только если поды ходят не под ролью мигратора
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
// server/plugins/jobs.ts; очередь — { ...SCHEDULE_TICK, expireInSeconds: 600 }, расписание — { cron: '20 2 * * *', missed: 'once' }
import { runChecks } from '@mttzzz/nuxt-stack/checks'

import checks from '../checks'
import { db } from '../utils/db'
import { jobs } from '../utils/jobs'

export default jobs.plugin(() => {
  void jobs.workSchedules({ 'checks.nightly': () => runChecks({ db, checks }) })
})
```

О чём придёт событие в Sentry:

| Что случилось                                                    | Событие                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| строка появилась или вернулась; в первый прогон — все            | «заказ отправлен без единой позиции: новых 1, всего 4» и до двадцати `id` новых            |
| строка на месте с прошлого раза, строка ушла                     | —                                                                                          |
| ответа нет: ошибка в запросе, вышел срок, строк больше 10 000    | «orders.empty: ответа нет: column "sent_at" does not exist», пока причина та же — один раз |
| исключение больше не нужно: такой строки среди нарушений уже нет | предупреждение, один раз: лишнее исключение скрыло бы ту же поломку в следующий раз        |

У каждой новости свой issue: четвёртая строка не теряется в открытом issue трёх старых. Те же строки вернулись — открывается прежний. Итог прогона
лежит в задаче (`pgboss.job.output`) и строкой в журнале: сколько вопросов задано, где сколько строк, что без ответа.

- **`id` — ключ строки, а не почта и не имя:** он уходит в Sentry. Остальные колонки запроса пакет не читает, из отказа базы берёт только текст без
  значений строк, а `id` с пробелом или `@` не принимает. Ключ зовётся иначе — `select key as id`, из двух колонок — склейте:
  `order_id || ':' || user_id as id`.
- **Вопрос — о том, чего быть не может.** Что доделывает фон, отсеките сроком (`created_at < now() - interval '1 hour'`), целый законный случай —
  условием в `where`, отдельную строку — в `except` с причиной.
- Спрашивает пакет только чтением: запись внутри вопроса отвергает сама база. На вопрос — 10 секунд, свой срок — `deadlineMs`, меньше срока запроса у
  клиента (60 секунд). Сломанный или медленный остальным не мешает.
- Имя вопроса — часть данных: под ним лежит прошлый ответ. Переименовали — все его строки снова новые.
- Два расписания с разными списками друг другу не мешают, два сервера разом о строке скажут один раз.
- `find` — запрос drizzle: `sql` или построитель, `new QueryBuilder().select({ id: orders.id }).from(orders).where(…)`. Построитель ловит
  переименованную колонку проверкой типов, `sql` — тестом ниже.
- Без pg-boss зовите `runChecks` из своего расписания: ему нужны только база и вопросы. Сорвался весь прогон — он бросает.

## Проверить самому

```ts
// test/integration/checks.test.ts — каждый вопрос можно задать нынешней схеме
import { askChecks } from '@mttzzz/nuxt-stack/checks'

test('на все вопросы есть ответ', async () => {
  const answers = await askChecks({ db, checks })
  expect(answers.filter(({ failure }) => failure !== undefined)).toEqual([])
})
```

`askChecks` только отвечает: ни базы, ни Sentry не трогает. То же из терминала, на копии данных — с неё и начинайте список:

```sh
POSTGRES_URL=postgres://… nuxt-stack data-checks # server/checks.ts, свой файл — аргументом; код 1 — чисто не всё
```

Файл с вопросами команда исполняет без Nuxt: берите в нём только `drizzle-orm` и таблицы схемы.

## Готовые вопросы

Только к таблицам, устройство которых знает пакет; о своих проект спрашивает сам.

- `interruptedOperations` — под умер посреди [`runOnce`](operations.md): человеку ответили «неизвестно, выполнилось ли действие», и проверить некому.
  Строки живут сутки, поэтому спрашивать надо каждую ночь.
- `bannedStillSignedIn({ sessions, users })` — таблицы Better Auth с плагином `admin`: заблокированный всё ещё внутри под своим именем или под чужим.
  `banUser` входов «как» не кончает, это делает `endUser` из [`/sessions`](sessions.md).

О проваленных задачах спрашивать не нужно: о них сообщает [`/jobs`](../README.md#задачи).
