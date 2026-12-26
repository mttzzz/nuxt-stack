# People's files — `/uploads`

A file goes from the browser straight to the storage, past the server. The server issues a **ticket** — a row in the database and a signed PUT — and a
write takes not an address but the **key of a ticket**. So nobody can name a foreign file, an abandoned one is removed by itself, and a repeated write
does not add a second file. Needs `drizzle-orm`; the migrator installs the `nuxt_stack_uploads` schema together with the operation keys.

```ts
// scripts/migrate-prod.ts
import { migrate } from '@mttzzz/nuxt-stack/migrate'
import { uploadsSchema } from '@mttzzz/nuxt-stack/uploads/migrate'

await migrate({ steps: [uploadsSchema()] }) // appRole — when the pods do not run under the migrator's role
```

```ts
// shared/utils/file-rules.ts — one rule for the form and the server
import { fileRule, IMAGE_FORMATS } from '@mttzzz/nuxt-stack/uploads/rules'

export const FILE_RULES = {
  avatar: fileRule({ maxMb: 5, formats: IMAGE_FORMATS }),
  contract: fileRule({ maxMb: 25, formats: ['PDF'] }),
  attachment: fileRule({ maxMb: 200 }), // any file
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
// server/api/deals/[id]/uploads.post.ts — the ticket; the endpoint checks the right
export default defineProtectedEventHandler(editDeals, async (event) => {
  const deal = await findDeal(event)
  return uploads.issue(event, 'contract', { target: deal.id, file: await readBody(event) })
})

// server/api/deals/[id]/files.post.ts — the write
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

// deleting a record — in its transaction
await uploads.release(tx, 'contract', { target: deal.id, files: [file.key] })

// the clean-up — on a schedule, once an hour
jobs.workSchedules({ 'uploads.collect': uploads.collect })
```

```ts
// the form
import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'

const problem = FILE_RULES.contract.check(file) // «Файл «акт.docx» не подходит: нужен PDF» or undefined

const saved = await uploadFiles(files, {
  ticket: (file) => $fetch(`/api/deals/${id}/uploads`, { method: 'POST', body: file }),
  save: (keys) => $fetch(`/api/deals/${id}/files`, { method: 'POST', body: { keys, title } }),
  onProgress: (percent) => (progress.value = percent),
  signal: cancel.signal,
})
```

## A write is one call

`write` checks that every ticket was issued to this person for this target less than a day ago, that the file is in the storage and is inside the
format it promised, then spends the tickets and calls `save` in one transaction. Rolled back, the tickets survive, and the same batch is written by
the next attempt.

- **A repeat gets the first answer.** The browser re-sends a POST by itself, and a person presses again after «неизвестно, выполнилось ли действие»:
  with the same keys `save` does not run twice. `useOperation` is not needed while there are files; a write without files keys on it. The same files
  with another body are a 409 «Эти файлы уже сохранены».
- What has to happen once — a job, a notification — goes inside `save`: the code after `write` runs for a repeat too.
- `target` is the one the ticket was issued for; not naming it is an error, not «any». With no record yet, the target is the person,
  `event.context.user.id`, and the folder is a shared one, `folder: () => 'orders'`: somebody else may delete the record.
- Exactly one file: `keys: z.tuple([z.string()])` in the body schema, and `save` gets `[file]`. Let the previous one go there too:
  `save: async (tx, [file]) => { …; await uploads.release(tx, 'avatar', { target: userId, files: [previous.image] }) }`.
- `prepare(files)` is slow work before the transaction: re-encoding HEIC, checking a photo, making a preview. Its result is the third argument of
  `save`, and its refusal refuses the whole write. A repeat may run it again.
- `file.type` is the real type by the first bytes when the rule names formats: a PNG named `.jpg` arrives as `image/png`. A file you re-encode goes
  under the same key.
- A limit from settings is a second rule in the ticket endpoint: `const problem = fileRule({ maxMb: settings.maxMb }).check(file)`.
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

A purpose with `isPrivate: true` writes files only a signed address opens, though its storage has `acl: 'public-read'`.

A purpose with `unwritten: { files: 150, maxMb: 2_000 }` limits what one person uploads in a day and never writes: past that a ticket is a 429
`UPLOADS_LIMIT` with words.

## When the browser cannot reach the storage

```ts
// server/api/uploads.put.ts
export default uploads.relay

// nuxt.config.ts — for files over 128 MB
stack: { server: { bodyLimitsMb: { '/api/uploads': 500 } } }
```

With `relayUrl`, a file the storage did not take travels through the server as a stream: 200 MB add single megabytes to its memory. The tab takes a
storage for unreachable only when no answer came and not a byte had left, and only while the server gets through; a refusal or a connection cut later
concerns that file alone. A silent host is waited for five seconds, on the first file only. A bucket without CORS works this way too, and once CORS is
set up, files go direct by themselves. Write the project's middleware with `defineMiddleware` from `nitro`: with `nuxt/server` every request body is
held in memory whole.

## The nightly audit

```ts
const refs = await db.select({ key: dealFiles.key }).from(dealFiles)
const { lost, orphans } = await uploads.audit(refs.map(({ key }) => key))
```

`lost` are records whose file is not there, `orphans` are files older than two days that nothing refers to; nothing is changed. Pass keys or public
addresses from all tables at once: a file that was not named counts as extra. The audit looks under the `folder` of each purpose, so former folders
with another beginning are not compared. Filter out the copies that have no row (previews) by folder yourself. Files a stopped clean-up has not
reached show up in `orphans` too.

## Traps

- A check the first attempt itself makes untrue («the slot is taken») goes inside `prepare` or `save`. Before `write` it refuses the repeat although
  the file is written.
- The result of `save` waits for a repeat in the database, so it is plain JSON: dates come back as strings, on the first answer too.
- A draft lives longer than a ticket: write a draft's file at once, not when it is sent.
- The signed link lives 15 minutes, after the write too: within them a person can replace their own file with another of the same size and type.
- Progress at 99 means the bytes have left and the write is awaited. Cancel stops the upload, not the write.
- While `uploadFiles` runs, the tab does not reload for a new version; no `isSaving` of your own is needed for it.
- Old tabs send an address, not a key: accept both for one release, the address only through `storage.keyUnder`.
