# Пульс обменов с чужими службами

`/flows` замечает, что задача прошла, а дело не сделано: служба ответила пустым списком, положила ошибку в тело ответа с кодом 200, токен кончился, и
код вышел раньше. Исключения нет, поэтому очередь зелёная, а Sentry молчит. Здесь исход каждого обмена называет сам код, счётчики копятся в таблице
`nuxt_stack_flows.flows` базы проекта, а тревогу поднимает правило мониторинга, которое её читает. Нужен `drizzle-orm`; таблицу ставит мигратор.

```ts
// server/flows.ts — список читают и приложение, и мигратор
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

await migrate({ steps: [flowsSchema({ flows: flowList, appRole: 'my_app' })] }) // appRole — только если поды ходят не под ролью мигратора
```

```ts
// server/utils/flows.ts
import { createFlows } from '@mttzzz/nuxt-stack/flows'

import { flowList } from '../flows'
import { db } from './db'

export const flows = createFlows({ db, flows: flowList })
```

Дальше — там, где идёт обмен:

```ts
import { done, skipped } from '@mttzzz/nuxt-stack/flows'

import { flows } from '../utils/flows'

const rows = await flows.run('bank.statement', async () => {
  if (!token) return skipped('нет токена')
  const rows = await readStatement(token)
  await save(rows)
  return done(rows.length, rows) // `rows` вернёт `run`
})

await flows.record('shop.orders', done(orders.length)) // обмен уже прошёл: вебхук, чужая задача
```

| Работа вернула                | Записано                | Что это значит                                               |
| ----------------------------- | ----------------------- | ------------------------------------------------------------ |
| `done(n)`                     | `done` + 1, `items` + n | обмен прошёл, `n` — how much NEW came or left                |
| `done(0)`                     | `empty` + 1             | прошёл, нового нет: это тоже успех                           |
| `refused('…')` или исключение | `refused` + 1, причина  | служба отказала, или её ответ не годится                     |
| `skipped('…')`                | `skipped` + 1, причина  | до службы не дошло. Не успех: иначе забытый токен не заметят |
| `AbortError`                  | ничего                  | попытку остановила выкатка, скажет следующая                 |

- Работа, которая не назвала исход, не соберётся. Код 200 — ещё не `done`: ошибка лежит в теле — верните `refused`. `done(undefined)` и `done(NaN)`
  считаются отказом: так выглядит поле, которое служба переименовала.
- Исключение доходит до вызвавшего тем же объектом, и задача падает и повторяется как прежде.
- Срок запроса задавайте через `AbortSignal.timeout`: его `TimeoutError` — отказ. Свой `abort()` по таймеру от выкатки не отличить. Так же pg-boss
  обрывает задачу, которая не уложилась в `expireInSeconds`: в пульс она не попадёт, её покажет только алерт упавших задач. Срок запроса держите
  короче.
- Пульс работе не мешает. База молчит — `run` ждёт записи не дольше секунды, а она дойдёт потом; не записалось — строка в журнале раз в сутки на
  причину. Забытый шаг мигратора — ещё и событие Sentry, в нём назван `flowsSchema`.
- Список один на базу. Выкатка добавляет новые потоки и удаляет те, которых в нём нет, вместе со счётчиками; переименованный — это снятый и новый.

## Какой вид выбрать

| Вид        | Что для правила тишина                                                                                | Кому подходит                                   |
| ---------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `schedule` | три ритма (`everySeconds`) подряд без успеха, в том числе когда задачу перестали запускать            | обмен по расписанию: выписка, курсы, сверка     |
| `people`   | `items` намного меньше обычного для этих часов, а другие потоки `people` проекта в норме: не выходной | обмен начинают люди: заказы, звонки, вебхуки    |
| `rare`     | ничего; как и у остальных, видна доля отказов                                                         | обмен от случая к случаю: страна по адресу, чат |

`people` — потоку, который приносит хотя бы 5 штук в неделю; на меньшем ставьте `rare`. От объёма зависит, как скоро тревога: от сотни в день — часы, от
тридцати — пара дней, меньше — почти неделя. Соседи считаются в одной базе: единственный поток `people` сравнить не с чем, и о нём скажут дней через
пять. Порогов в коде проекта нет, они в самом правиле.

`schedule` в `done(n)` называет, сколько пришло, а не 1 за прогон: по этому числу видно, что список, который всегда был полным, стал пустым.

## Рецепты

**Одна задача кормит несколько потоков.** Сам обмен — поток `schedule`: в нём видны отказ и тишина. То, что он приносит, — свои потоки: видно и то,
что возвраты идут, а заказы пропали.

```ts
const report = await flows.run('shop.report', async () => {
  const report = await readShop()
  return done(report.orders.length + report.refunds.length, report)
})
await flows.record('shop.orders', done(report.orders.length))
await flows.record('shop.refunds', done(report.refunds.length))
```

**Ждём ответа:** письмо отдали — доставлено ли, счёт выставили — оплачен ли. Своего вида у этого нет: задача по расписанию считает неотвеченное в
таблице проекта.

```ts
await flows.run('mail.delivery', async () => {
  const { late, delivered } = await countLetters()
  return late > 0 ? refused(`писем без ответа дольше часа: ${late}`) : done(delivered)
})
```

**Плановая пауза** — в `everySeconds`. Обмен стоит ночью 12 часов — три ритма должны быть длиннее: `5 * 3600`, как бы часто он ни шёл днём. Долго
ждать тревогу не хотите — не останавливайте задачу: ночное `done(0)` тоже успех.

**Несколько счетов за прогон.** Отказ одного — это отказ или нет, решает код:

```ts
await flows.run('bank.statement', async () => {
  const results = await Promise.allSettled(accounts.map(readAccount))
  const read = results.filter((result) => result.status === 'fulfilled')
  if (read.length < accounts.length) return refused(`прочитано счетов: ${read.length} из ${accounts.length}`)
  return done(read.flatMap(({ value }) => value).length)
})
```

Счета известны заранее — заведите каждому свой поток: будет видно, который замолчал.

**Другой язык** пишет в ту же таблицу одним запросом. Поток объявляют в том же списке: строку ставит мигратор. Не пишите внутри своей транзакции:
до её конца строка заперта, и остальные писатели ждут.

```sql
update nuxt_stack_flows.flows set done = done + 1, items = items + 12, last_success_at = now() where name = 'shop.orders';
update nuxt_stack_flows.flows set empty = empty + 1, last_success_at = now() where name = 'shop.orders';
update nuxt_stack_flows.flows set refused = refused + 1, last_failure_at = now(), last_reason = 'магазин ответил 403' where name = 'shop.orders';
-- не ходил — то же, что отказ, но в `skipped`
```

## Причина

Последняя причина лежит в `last_reason` и базы проекта не покидает: правило читает только счётчики и время. Из исключения остаётся первая строка
корня `cause` до первой `{` или тега, не длиннее 200 знаков, без секретов, которые пакет вырезает из журнала, а от адреса — только хост: тело ответа,
SQL и ключ в пути туда не попадают. Со своим текстом — то же самое, но имя, телефон, почту, номер счёта и секрет без говорящего имени пакет не
узнает: не пишите их. «Банк ответил 403», а не «403 для Анны Ивановой».

## Чего здесь нет

- Очереди: упавшую, застрявшую и невзятую задачу видят алерты pg-boss.
- Событий: исключение приходит в Sentry как раньше, а `refused` и `skipped` — нет. Нужно событие — `logger.error` рядом.
- Истории: счётчики только растут, по часам их раскладывает мониторинг.
