# Operation key

`/operations` is for a write that must not be executed twice. The browser itself resends a POST after an HTTP/2 or HTTP/1.1 connection break (`retry: 0` does not
affect this), and a person clicks again after «неизвестно, выполнилось ли действие». A retry with the same key does not redo the work but gets
the outcome of the first attempt. `drizzle-orm` is required; the migrator installs the `nuxt_stack_operations` schema.

```ts
// scripts/migrate-prod.ts
import { migrate } from '@mttzzz/nuxt-stack/migrate'
import { operationsSchema } from '@mttzzz/nuxt-stack/operations/migrate'

await migrate({ steps: [operationsSchema({ appRole: 'my_app' })] }) // appRole — only if the pods do not connect under the migrator's role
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
    run: async () => (await createOrder(body)).id, // balance and stock checks go inside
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

`run<T>(url, options?, request?)`: the options are `method` (POST by default), `query`, `body`, `headers`, `signal`, `timeout`; the operation
key is added to your headers. The request goes through the app's `$fetch`, and if you need your own transport (an upload with progress, your own API client), pass it as the third
argument `(url, options) => Promise<T>`: the header with the key is already in `options.headers`.

```ts
await run(`/api/orders/${id}/files`, { body: form }, (url, options) => upload(url, options))
```

What a retry will see:

- the first attempt is still running: it waits for it and gets the same response, on this pod or on another;
- it succeeded: `reply` builds the response anew; it was refused: the same status, `code` and text (`details` and the rest are not stored);
- `run` crashed unexpectedly: 500 `INTERNAL_ERROR` without the error text. It does not execute again: what managed to happen is unknown. After
  the response the tab takes a new key, and the next click executes the action again;
- the pod running the first one died in the middle of `run`: 409 `OPERATION_UNKNOWN` after about 15 seconds: the person must check for themselves whether the action was done;
- it waited longer than `waitMs` (30 seconds): 409 `OPERATION_RUNNING`, the key stays the same;
- the same key with a different body: 409 `OPERATION_KEY_REUSED`.

**When the key changes.** `useOperation` takes a new one only after a success and after a refusal that the server marked as the key's outcome (the
`x-operation-outcome: final` header): a crashed `run`, a deliberate 4xx from `reply` (404 «запись удалена»), `OPERATION_DONE`, `OPERATION_UNKNOWN`,
`OPERATION_KEY_REUSED` after the first attempt has ended, `OPERATION_KEY_INVALID`. Everything else keeps the key (a connection break, 502–504, 503 «сессию не
прочитать», 401, 429, `OPERATION_RUNNING`, a failure of `reply` or of the database, any refusal before `runOnce`): the first attempt may have done the work, and the next
click will get its outcome. A refusal from `run` in `runOnceInTransaction` also keeps the key: the transaction rolled back, and with that key everything executes again.

A key applies together with the person and the address (method, path and query); rows live for a day. Without the `Idempotency-Key` header it is just `run` and
`reply`. `operationKey(event)` returns the key, in case your own service is already idempotent by id.

**Without `reply`** only the fact that it is done is written to the database (a secret that is shown only once): a retry that catches the first attempt on the same pod
gets its response from memory, the others get 409 `OPERATION_DONE`.

**Work only in your own database**: `runOnceInTransaction(event, { userId, body, run: (tx) => …, reply })`: the key and the write are in one transaction,
so a retry with the same key is always safe: if it rolled back, the retry does the work itself; if it committed, the retry gets the response. After any unexpected
failure the tab retries with the same key. The retry waits for the first one on a unique index and holds a pool connection for that time; the wait limit
(`lock_timeout`) is set for a single transaction, so a pooler in transaction mode does not interfere. A refusal from `run` is not remembered.

**Uploads.** Return a finished result before you read the file and before you wait in your own queue:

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

A `multipart` body is not hashed; `content-length` is compared. Chromium and WebKit over HTTP/2 and HTTP/1.1 receive a response sent before the end of the body as a normal
response, not as a connection break (verified on 20 MB).

Pitfalls:

- always pass `body` wherever there is one: without it, a different body under the same key can be told apart only by its length. Its hash goes into the database; the length of the actual
  body does so only when `body` is not passed. Do not pass a secret from the body (a password): a short one could be guessed even from the hash.
- An action, for the tab, is the method, the address with `query`, and the body; headers are not part of it. By this it decides whether this is a retry or a new action, and
  joins a double click. Put everything that distinguishes one action from another (part number, kind of decision) into the address, `query` or body: two
  calls that differ only in a header are one action, and the second gets the response of the first without going to the server. `Date.now()` or a random value in
  the body, on the contrary, makes every click a new action.
- JSON values, `URLSearchParams`, `FormData` and files are compared by content; a file by name, size, type and modification time, not by
  bytes.
- A buffer, a typed array, a stream, `Map`, `Set`, `Blob` (and a `File.slice` piece), a foreign class, a file with a modification time later than the page opening
  (assembled by code, any `Blob` inside `FormData`, one just saved), and anything that has such a thing inside, cannot be compared by content: it is the same
  action only with the same object. A double click and a retry with it go with one key, while a new object is a new action, including after
  the form is opened again. Do not overwrite such an object in place for another action: while the first one is running, the second would get its response.
- Keys live in the memory of the tab, not of the form: a form closed and opened again sends the previous one, and two identical actions, until the first has finished, are one.
  No more than a hundred unclosed ones are remembered; a page reload loses them.
- **A key with an unknown outcome lasts ten minutes after the last attempt.** Later, the same action counts as new: the server remembers the outcome for a day, and
  «ок» sent to a chat an hour later would otherwise get the response of the previous one. Within the ten minutes, a deliberate repeat also gets the same response: where this
  matters (unlinked and linking again), `reply` must check that what was done is still in effect, and refuse otherwise.
- Your own transport must throw on failure: an error caught inside it is a success for `useOperation`, and the key will change.
- The transport's error must carry the response (`error.response`), as with `$fetch`. Your own API client without it will not see the mark and will keep the previous key: after
  a refusal, the same action will keep getting the same refusal until the page is reloaded. For an API on another origin, `x-operation-outcome` must be named in
  `Access-Control-Expose-Headers`.
- WebKit, unlike Chromium, does not resend an interrupted POST by itself: a retry happens only when a person does it.
- A `reply` that reads a list (`where id in (…)`) must check the number of rows and throw 404 if some are missing: records were deleted in the meantime, and the page would show an empty list
  as a success.
- An "already exists" check in the form before sending must not stand in the way of a retry: the first attempt made the record, the response was lost, and the second
  click would not reach the server. Skip it while the outcome of the previous one is unknown (`describeFailure(error).isOutcomeUnknown`).
- Cookies and headers of the first attempt are not stored: the key is not suitable for sign-in. Set the status code of a successful response in `reply`, not in `run`.
- Unique indexes must stay in place: the key is about the response, the index is about the data.
