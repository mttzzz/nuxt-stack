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
- Refusals carry words for a person: 400 and 422. The code `UPLOAD_NOT_FOUND` means the file has to be uploaded again, and `uploadFiles` does that
  itself: at once when it had sent files it remembered — the same `File` may have gone to another form before — and with the next call otherwise.

## Deleting

One clean-up erases files, `collect`, once an hour: those nobody wrote within a day, and those `release` handed over. Nothing is erased earlier, so a
rolled-back deletion loses nothing, and a storage or a pod that is down only postpones the work. The other side of it: a deleted file, a replaced
public avatar too, stays reachable by its address for up to an hour. `onDelete(key)` is called before the file: previews, a cache entry. Tickets of
a purpose this build does not know are left alone, with a line in the log: their files stay until the purpose is back under that name.

`release` takes keys and public addresses as the database holds them, but only inside `folder(target)`: otherwise a record holding a foreign address
would delete someone else's file. Anything else stays in the storage and is named in the log. Files of an older layout are accepted once the purpose
names their folders — for `release` only, nothing is written there:

```ts
contract: { rule: FILE_RULES.contract, folder: (dealId) => `deals/${dealId}/files`, formerFolders: (dealId) => [`deals/${dealId}`] },
```

Name them as narrowly as the old layout allows: a former folder opens everything under it to the records of that target.

## Когда браузер не достаёт до хранилища

```ts
// server/api/uploads.put.ts
export default uploads.relay

// nuxt.config.ts — файлам больше 128 МБ
stack: { server: { bodyLimitsMb: { '/api/uploads': 500 } } }
```

With `relayUrl`, a file the storage did not take travels through the server as a stream: 200 MB add single megabytes to its memory. The tab takes a
storage for unreachable only when no answer came and not a byte had left; a refusal or a connection cut later concerns that file alone. A silent host
is waited for five seconds, on the first file only. A bucket without CORS works this way too, and once CORS is set up, files go direct by themselves.
Write the project's middleware with `defineMiddleware` from `nitro`: with `nuxt/server` every request body is held in memory whole.

## Ночная сверка

```ts
const refs = await db.select({ key: dealFiles.key }).from(dealFiles)
const { lost, orphans } = await uploads.audit(refs.map(({ key }) => key))
```

`lost` are records whose file is not there, `orphans` are files older than two days that nothing refers to; nothing is changed. Pass keys or public
addresses from all tables at once: a file that was not named counts as extra. The audit looks under the `folder` of each purpose, so former folders
with another beginning are not compared. Filter out the copies that have no row (previews) by folder yourself. Files a stopped clean-up has not
reached show up in `orphans` too.

## Ловушки

- Проверку, которую первая попытка сама делает неправдой («место уже занято»), ставьте внутрь `prepare` или `save`. Перед `write` она откажет
  повтору, хотя файл записан.
- Итог `save` ждёт повтора в базе, поэтому это простой JSON: даты из него приходят строками и с первого раза.
- Черновик живёт дольше билета: файл черновика записывайте сразу, а не при отправке.
- Подписанная ссылка живёт 15 минут, и после записи тоже: свой файл за это время можно заменить другим того же размера и типа.
- Прогресс на 99 — байты ушли, ждём запись. Отмена обрывает загрузку, но не запись.
- Пока идёт `uploadFiles`, вкладка на новую версию не перезагружается; свой `isSaving` для этого не нужен.
- Прежние вкладки пришлют адрес, а не ключ: один выпуск принимайте оба, адрес — только через `storage.keyUnder`.
