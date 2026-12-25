# Файлы людей — `/uploads`

Файл едет из браузера прямо в хранилище, мимо сервера. Сервер выдаёт **билет** — строку в базе и подписанный PUT, — а запись принимает не адрес, а
**ключ билета**. Поэтому чужой файл не назвать, брошенный убирается сам, а повтор записи не добавляет второй файл. Нужен `drizzle-orm`; схему
`nuxt_stack_uploads` ставит мигратор, вместе с ключами операций.

```ts
// scripts/migrate-prod.ts
import { migrate } from '@mttzzz/nuxt-stack/migrate'
import { uploadsSchema } from '@mttzzz/nuxt-stack/uploads/migrate'

await migrate({ steps: [uploadsSchema()] }) // appRole — если поды ходят не под ролью мигратора
```

```ts
// shared/utils/file-rules.ts — одно правило для формы и сервера
import { fileRule, IMAGE_FORMATS } from '@mttzzz/nuxt-stack/uploads/rules'

export const FILE_RULES = {
  avatar: fileRule({ maxMb: 5, formats: IMAGE_FORMATS }),
  contract: fileRule({ maxMb: 25, formats: ['PDF'] }),
  attachment: fileRule({ maxMb: 200 }), // любой файл
}
```

```ts
// server/utils/uploads.ts
import { createUploads } from '@mttzzz/nuxt-stack/uploads'

export const uploads = createUploads({
  db,
  storage,
  relayUrl: '/api/uploads',
  purposes: {
    avatar: { rule: FILE_RULES.avatar, folder: (userId) => `avatars/${userId}`, onDelete: deletePreviews },
    contract: { rule: FILE_RULES.contract, folder: (dealId) => `deals/${dealId}`, storage: privateStorage },
  },
})
```

```ts
// server/api/deals/[id]/uploads.post.ts — билет; право проверяет ручка
export default defineProtectedEventHandler(editDeals, async (event) => {
  const deal = await findDeal(event)
  return uploads.issue(event, 'contract', { target: deal.id, file: await readBody(event) })
})

// server/api/deals/[id]/files.post.ts — запись
const bodySchema = z.object({ keys: z.array(z.string()).min(1).max(20), title: z.string() })

export default defineProtectedEventHandler(editDeals, async (event) => {
  const deal = await findDeal(event)
  const body = await readValidatedBody(event, bodySchema)
  return uploads.write(event, 'contract', {
    target: deal.id,
    body,
    save: (tx, files) =>
      tx
        .insert(dealFiles)
        .values(files.map((file) => ({ ...file, dealId: deal.id, title: body.title })))
        .returning(),
  })
})

// удаление записи — в её транзакции
await uploads.release(tx, 'contract', { target: deal.id, files: [file.key] })

// уборка — расписанием, раз в час
jobs.workSchedules({ 'uploads.collect': uploads.collect })
```

```ts
// форма
import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'

const problem = FILE_RULES.contract.check(file) // «Файл «акт.docx» не подходит: нужен PDF» или undefined

const saved = await uploadFiles(files, {
  ticket: (file) => $fetch(`/api/deals/${id}/uploads`, { method: 'POST', body: file }),
  save: (keys) => $fetch(`/api/deals/${id}/files`, { method: 'POST', body: { keys, title } }),
  onProgress: (percent) => (progress.value = percent),
  signal: cancel.signal,
})
```

## Запись — один вызов

`write` проверяет, что каждый билет выдан этому человеку под эту цель и не старше суток, что файл лежит в хранилище и внутри он того формата, какой
обещал, а потом тратит билеты и зовёт `save` в одной транзакции. Откатилась — билеты целы, и та же пачка запишется со следующей попытки.

- **Повтор получает первый ответ.** Браузер сам переотправляет POST, а человек жмёт ещё раз после «неизвестно, выполнилось ли действие»: с теми же
  ключами `save` второй раз не выполняется. `useOperation` здесь не нужен, пока файлы есть; у записи без файлов ключ операции — он. Те же файлы с другим
  телом — 409 «Эти файлы уже сохранены».
- Что обязано случиться один раз — задача, уведомление, — ставьте внутри `save`: код после `write` выполнится и у повтора.
- `target` — та же цель, что при выдаче билета; не названа — ошибка, а не «любая». Записи ещё нет — цель сам человек, `event.context.user.id`, а каталог
  общий, `folder: () => 'orders'`: удалять запись будет, может быть, другой.
- Файл ровно один — `keys: z.tuple([z.string()])` в схеме тела, и в `save` придёт `[file]`. Прежний отпустите там же:
  `save: async (tx, [file]) => { …; await uploads.release(tx, 'avatar', { target: userId, files: [previous.image] }) }`.
- `prepare(files)` — долгое до транзакции: перекодировать HEIC, проверить фото, снять превью. Его итог приходит третьим аргументом в `save`, а отказ из него
  отказывает всей записи. Повтор может выполнить его второй раз.
- `file.type` — настоящий тип по первым байтам, если правило называет форматы: PNG под именем `.jpg` придёт как `image/png`. Перекодируете файл — кладите
  его под тем же ключом.
- Предел из настроек — вторым правилом в ручке билета: `const problem = fileRule({ maxMb: settings.maxMb }).check(file)`.
- Отказы — со словами для человека: 400 и 422. Код `UPLOAD_NOT_FOUND` — файл надо загрузить заново; `uploadFiles` со следующим вызовом сделает это сам.

## Удаление

Файлы стирает одна уборка, `collect`, раз в час: невостребованные сутки и те, что отдал `release`. Раньше срока их не стирает никто, поэтому откат
удаления ничего не теряет, а упавшее хранилище или под только откладывают уборку. `release` берёт из базы и ключи, и публичные адреса; что лежит не в
каталоге цели, не тронет. `onDelete(key)` зовётся перед файлом: превью, запись в кеше.

## Когда браузер не достаёт до хранилища

```ts
// server/api/uploads.put.ts
export default uploads.relay

// nuxt.config.ts — файлам больше 128 МБ
stack: { server: { bodyLimitsMb: { '/api/uploads': 500 } } }
```

С `relayUrl` файл, который не принял сам бакет, едет через сервер потоком: 200 МБ прибавляют ему единицы мегабайт памяти. Молчащий хост вкладка ждёт пять секунд
и только на первом файле. Годится и бакету, где не настроен CORS: заработает CORS — файлы сами пойдут напрямую. Middleware проекта — на `defineMiddleware`
из `nitro`: на `nuxt/server` он складывает тело каждого запроса в память целиком.

## Ночная сверка

```ts
const refs = await db.select({ key: dealFiles.key }).from(dealFiles)
const { lost, orphans } = await uploads.audit(refs.map(({ key }) => key))
```

`lost` — записи, у которых нет файла, `orphans` — файлы старше двух суток, на которые никто не ссылается; ничего не меняет. Передавайте ключи или публичные
адреса из всех таблиц сразу: файл, о котором не сказали, окажется лишним. Копии, которых в базе нет (превью), отсейте по каталогу сами. Файлы, до которых не
дошла остановившаяся уборка, тоже попадут в `orphans`.

## Ловушки

- Проверку, которую первая попытка сама делает неправдой («место уже занято»), ставьте внутрь `prepare` или `save`. Перед `write` она откажет
  повтору, хотя файл записан.
- Итог `save` ждёт повтора в базе, поэтому это простой JSON: даты из него приходят строками и с первого раза.
- Черновик живёт дольше билета: файл черновика записывайте сразу, а не при отправке.
- Подписанная ссылка живёт 15 минут, и после записи тоже: свой файл за это время можно заменить другим того же размера и типа.
- Прогресс на 99 — байты ушли, ждём запись. Отмена обрывает загрузку, но не запись.
- Пока идёт `uploadFiles`, вкладка на новую версию не перезагружается; свой `isSaving` для этого не нужен.
- Прежние вкладки пришлют адрес, а не ключ: один выпуск принимайте оба, адрес — только через `storage.keyUnder`.
