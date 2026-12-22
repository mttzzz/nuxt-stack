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
  const input = { productId: props.productId, quantity: 1 }
  await run(input, (headers) => $fetch('/api/orders', { method: 'POST', headers, body: input }))
}
</script>
```

Что увидит повтор:

- первая попытка ещё идёт — дождётся её и получит тот же ответ, на этом же поде или на другом;
- прошла — ответ соберёт `reply` заново; отказ — те же статус, `code` и текст (`details` и прочее не хранятся);
- упал неожиданно `run` — 500 `INTERNAL_ERROR` без текста ошибки. Заново не выполняет: что успело случиться, неизвестно. Вкладка берёт после
  ответа новый ключ, и следующее нажатие выполнит действие снова;
- под первой умер посреди `run` — 409 `OPERATION_UNKNOWN` примерно через 15 секунд: человек проверяет сам;
- ждала дольше `waitMs` (30 секунд) — 409 `OPERATION_RUNNING`, ключ остаётся прежним;
- тот же ключ с другим телом — 409 `OPERATION_KEY_REUSED`.

**Сбой после записи.** Если работа сделана или могла быть сделана, а ответ не собрался — неожиданно упал `reply`, оборвался COMMIT в
`runOnceInTransaction`, не прочиталась строка ключа, — ответ несёт заголовок `x-operation-retry: same-key`, и `useOperation` ключ не меняет:
следующее нажатие получит исход, а не выполнит работу второй раз. Отказ, брошенный из `reply` нарочно (404 «запись удалена»), — обычный ответ.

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

- `body` передавайте всегда, где он есть: без него чужое тело под тем же ключом отличается только длиной.
- `input` у `run` — всё, что отличает одно действие от другого, включая id из адреса: по нему вкладка решает, повтор это или новое действие, и
  присоединяет двойной щелчок. Отправлять ровно `input`: `Date.now()` или случайное значение в теле — это уже «другое тело».
- Файлы сравниваются по имени, размеру, типу и времени правки, а не по содержимому.
- Ключ живёт в памяти вкладки и только пока исход неизвестен (нет ответа, 502–504 шлюза, `OPERATION_RUNNING`, `x-operation-retry`).
  Перезагрузка страницы его теряет.
- В `reply` не заворачивайте неожиданную ошибку в `internalAppError`: для пакета это отказ, и ключ сменится.
- Свой клиент API, который не отдаёт ответ в ошибке (`error.response`), заголовок не увидит и возьмёт новый ключ. API на другом origin —
  заголовок нужно назвать в `Access-Control-Expose-Headers`.
- WebKit, в отличие от Chromium, оборванный POST сам не переотправляет: повтор — только действие человека.
- Cookie и заголовки первой попытки не хранятся: для входа ключ не годится. Код успешного ответа ставьте в `reply`, а не в `run`.
- Уникальные индексы остаются: ключ — про ответ, индекс — про данные.
