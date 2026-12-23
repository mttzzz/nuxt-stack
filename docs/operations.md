# Ключ операции

`/operations` — запись, которую нельзя выполнить дважды. Браузер сам переотправляет POST после обрыва HTTP/2 или HTTP/1.1 (`retry: 0` этого не
касается), а человек жмёт ещё раз после «неизвестно, выполнилось ли действие». Повтор с тем же ключом не выполняет работу заново, а получает
исход первой попытки. Нужен `drizzle-orm`; схему `nuxt_stack_operations` ставит мигратор.

```ts
// scripts/migrate-prod.ts
import { migrate } from '@mttzzz/nuxt-stack/migrate'
import { operationsSchema } from '@mttzzz/nuxt-stack/operations/migrate'

await migrate({ steps: [operationsSchema({ appRole: 'my_app' })] }) // appRole — только если поды ходят не под ролью мигратора
```

```ts
// server/utils/operations.ts
import { createOperations } from '@mttzzz/nuxt-stack/operations'

import { db } from './db'

export const { runOnce, runOnceInTransaction, replayOperation } = createOperations({ db })
```

```ts
// server/api/orders.post.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { readValidatedBody } from 'nitro/h3'
import { z } from 'zod'

import { runOnce } from '../utils/operations'
import { createOrder, readOrder } from '../utils/orders'

const orderSchema = z.object({ productId: z.string(), quantity: z.number().int().positive() })

export default defineAuthenticatedEventHandler(async (event) => {
  const body = await readValidatedBody(event, orderSchema)
  return runOnce(event, {
    userId: event.context.user.id,
    body,
    run: async () => (await createOrder(body)).id, // проверки баланса и остатка — внутри
    reply: (id) => readOrder(id),
  })
})
```

```vue
<!-- app/components/OrderButton.vue -->
<script setup lang="ts">
import { useOperation } from '@mttzzz/nuxt-stack/operations/client'

const props = defineProps<{ productId: string }>()
const { run, isRunning } = useOperation()

async function order() {
  await run('/api/orders', { body: { productId: props.productId, quantity: 1 } })
}
</script>
```

`run<T>(url, options?, request?)`: опции — `method` (по умолчанию POST), `query`, `body`, `headers`, `signal`, `timeout`; ключ операции
добавляется к вашим заголовкам. Запрос идёт через `$fetch` приложения, а свой транспорт — загрузка с прогрессом, свой клиент API — третьим
аргументом `(url, options) => Promise<T>`: заголовок с ключом уже в `options.headers`.

```ts
await run(`/api/orders/${id}/files`, { body: form }, (url, options) => upload(url, options))
```

Что увидит повтор:

- первая попытка ещё идёт — дождётся её и получит тот же ответ, на этом же поде или на другом;
- прошла — ответ соберёт `reply` заново; отказ — те же статус, `code` и текст (`details` и прочее не хранятся);
- упал неожиданно `run` — 500 `INTERNAL_ERROR` без текста ошибки. Заново не выполняет: что успело случиться, неизвестно. Вкладка берёт после
  ответа новый ключ, и следующее нажатие выполнит действие снова;
- под первой умер посреди `run` — 409 `OPERATION_UNKNOWN` примерно через 15 секунд: человек проверяет сам;
- ждала дольше `waitMs` (30 секунд) — 409 `OPERATION_RUNNING`, ключ остаётся прежним;
- тот же ключ с другим телом — 409 `OPERATION_KEY_REUSED`.

**Когда ключ меняется.** `useOperation` берёт новый только после удачи и после отказа, который сервер пометил исходом ключа (заголовок
`x-operation-outcome: final`): сорвавшийся `run`, нарочный 4xx из `reply` (404 «запись удалена»), `OPERATION_DONE`, `OPERATION_UNKNOWN`,
`OPERATION_KEY_REUSED` после конца первой попытки, `OPERATION_KEY_INVALID`. Всё прочее ключ оставляет — обрыв, 502–504, 503 «сессию не
прочитать», 401, 429, `OPERATION_RUNNING`, сбой `reply` или базы, любой отказ до `runOnce`: первая попытка могла сделать работу, и следующее
нажатие получит её исход. Отказ из `run` в `runOnceInTransaction` тоже оставляет ключ: транзакция откатилась, и с ним всё выполнится заново.

Ключ действует в паре с человеком и адресом (метод, путь и query), строки живут сутки. Без заголовка `Idempotency-Key` — просто `run` и
`reply`. `operationKey(event)` отдаёт ключ, если свой сервис уже идемпотентен по id.

**Без `reply`** в базу пишется только «сделано» (секрет, который показывают один раз): повтор, заставший первую попытку на том же поде,
получит её ответ из памяти, остальные — 409 `OPERATION_DONE`.

**Работа только в своей базе** — `runOnceInTransaction(event, { userId, body, run: (tx) => …, reply })`: ключ и запись в одной транзакции,
поэтому повтор с тем же ключом всегда безопасен — откатилась, и он выполнит сам; закоммичена, и он получит ответ. После любого неожиданного
сбоя вкладка повторяет тем же ключом. Повтор ждёт первую на уникальном индексе и на это время держит соединение пула; срок ожидания
(`lock_timeout`) ставится на одну транзакцию, так что пулер в режиме transaction не мешает. Отказ из `run` не запоминается.

**Загрузки.** Готовый итог отдаётся до чтения файла и до своей очереди:

```ts
// server/api/files.post.ts
import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { readFormData } from 'nitro/h3'

import { readFiles, saveFiles } from '../utils/files'
import { replayOperation, runOnce } from '../utils/operations'

export default defineAuthenticatedEventHandler(async (event) => {
  const userId = event.context.user.id
  const ready = await replayOperation(event, { userId, reply: readFiles, waitMs: 90_000 })
  if (ready !== undefined) return ready
  const form = await readFormData(event)
  return runOnce(event, { userId, run: () => saveFiles(form), reply: readFiles, waitMs: 90_000 })
})
```

Тело `multipart` не хешируется, сверяется `content-length`. Ответ раньше конца тела Chromium и WebKit по HTTP/2 и HTTP/1.1 получают обычным
ответом, а не обрывом (проверено на 20 МБ).

Ловушки:

- `body` передавайте всегда, где он есть: без него чужое тело под тем же ключом отличается только длиной. В базу идёт его хеш, длина настоящего
  тела — только когда `body` не передан. Секрет из тела (пароль) не передавайте: короткий подобрали бы и по хешу.
- Действие для вкладки — это метод, адрес с `query` и тело; заголовки в него не входят. По нему она решает, повтор это или новое действие, и
  присоединяет двойной щелчок. Всё, что отличает одно действие от другого (номер части, вид решения), кладите в адрес, `query` или тело: два
  вызова, разные только заголовком, — одно действие, и второй получит ответ первого, не уйдя на сервер. `Date.now()` или случайное значение в
  теле, наоборот, делают каждое нажатие новым действием.
- По содержимому сравниваются значения JSON, `URLSearchParams`, `FormData` и файлы; файл — по имени, размеру, типу и времени правки, а не по
  байтам.
- Буфер, типизированный массив, поток, `Map`, `Set`, `Blob` (и кусок `File.slice`), чужой класс, файл с временем правки позже открытия страницы
  (собранный кодом, любой `Blob` внутри `FormData`, только что сохранённый) и всё, где такое лежит внутри, по содержимому не сравнить: это то же
  действие только с тем же объектом. Двойной щелчок и повтор с ним идут с одним ключом, а новый объект — новое действие, в том числе после
  открытия формы заново. Не переписывайте такой объект на месте под другое действие: пока первое идёт, второе получило бы его ответ.
- Ключи живут в памяти вкладки, а не формы: закрытая и открытая заново шлёт прежний, и два одинаковых действия, пока первое не кончилось, — одно.
  Незакрытых помнится не больше ста; перезагрузка страницы их теряет.
- **Ключ с неизвестным исходом живёт десять минут после последней попытки.** Позже такое же действие считается новым: сервер помнит исход сутки, и
  «ок», отправленное в чат через час, получило бы ответ прежнего. В пределах десяти минут такой же ответ получит и нарочный повтор: где это
  важно (отвязали и привязывают снова), `reply` проверяет, что сделанное ещё в силе, и иначе отказывает.
- Свой транспорт при сбое бросает: ошибка, пойманная внутри него, для `useOperation` — удача, и ключ сменится.
- Ошибка транспорта несёт ответ (`error.response`), как у `$fetch`. Свой клиент API без него пометку не увидит и оставит прежний ключ: после
  отказа то же действие будет получать тот же отказ до перезагрузки страницы. API на другом origin — `x-operation-outcome` нужно назвать в
  `Access-Control-Expose-Headers`.
- WebKit, в отличие от Chromium, оборванный POST сам не переотправляет: повтор — только действие человека.
- `reply`, который читает список (`where id in (…)`), сверяет число строк и на недостачу бросает 404: записи за это время удалили, а пустой список
  страница показала бы как успех.
- Проверка «такой уже есть» в форме до отправки не должна стоять на пути повтора: первая попытка запись сделала, ответ потерялся, и второе
  нажатие до сервера не дошло бы. Пропускайте её, пока исход прошлой неизвестен (`describeFailure(error).isOutcomeUnknown`).
- Cookie и заголовки первой попытки не хранятся: для входа ключ не годится. Код успешного ответа ставьте в `reply`, а не в `run`.
- Уникальные индексы остаются: ключ — про ответ, индекс — про данные.
