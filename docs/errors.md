# Request errors and the vue-query client

## Request errors — `/errors`, `/errors/server`

Parsing of request failures and server refusals under one contract: `createAppError` marks the response with `data.code`, and the browser trusts that the text is written for
a person. The package shows nothing itself — it returns the kind of failure and the text.

```ts
// server/api/users.post.ts
import { conflictFromUnique, createAppError } from '@mttzzz/nuxt-stack/errors/server'

await db
  .insert(users)
  .values(input)
  .catch((error: unknown) => {
    throw conflictFromUnique(error, { users_email_key: 'Такая почта уже есть' }) ?? error
  })
await bank.pay(input).catch((error: unknown) => {
  throw createAppError({ statusCode: 502, message: 'Банк не принял платёж', code: 'BANK_REFUSED', cause: error })
})

// app/utils/failure-text.ts
import { createFailureText } from '@mttzzz/nuxt-stack/errors'

export const failureText = createFailureText({
  codes: { ROUTE_NOT_FOUND: 'Приложение обновилось, перезагрузите страницу' },
})

const text = failureText(error, { fallback: 'Не удалось сохранить' }) // undefined — cancelled, nothing to show
```

`describeFailure(error)` — `{ kind, status?, code?, details?, data?, text?, isOutcomeUnknown, offline, cause }`. Order of precedence for the wording: `codes` → the text
of our server (with the `data.code` mark or in Russian, otherwise the first Russian validation hint) or of your own `throw new Error('…')` in Russian →
the text of the kind → `fallback`. A zod JSON list from `message` (`schema.parse` in `readValidatedBody`, `message: error.message`) is not shown
to a person: the same hint is taken from it.

In a portal with `@nuxtjs/i18n` the letters of a text mean nothing, and our refusals are said in the language of the page: [docs/languages.md](languages.md#refusals).

| `kind`         | When                                                  | Wording without a project dictionary                       |
| -------------- | ----------------------------------------------------- | ---------------------------------------------------------- |
| `aborted`      | cancelled by ourselves: the request signal is aborted | none (`undefined`)                                         |
| `network`      | no response, or it did not arrive whole               | «Нет связи, попробуйте ещё раз»                            |
| `timeout`      | the deadline passed                                   | «Сервер не отвечает, попробуйте ещё раз»                   |
| `unavailable`  | 502, 503, 504                                         | «Сервис недоступен, попробуйте через минуту»               |
| `unauthorized` | 401                                                   | «Сессия кончилась, войдите заново»                         |
| `forbidden`    | 403                                                   | `fallback`                                                 |
| `rejected`     | other 4xx                                             | `fallback`                                                 |
| `server`       | other 5xx                                             | `fallback`                                                 |
| `bug`          | an error in your own code — send it to Sentry         | the `message` of a plain `Error` in Russian, or `fallback` |

- `isOutcomeUnknown` — the write may have been executed: a POST with no response or with someone else's 502–504. Then, instead of the text of the kind, «Неизвестно, выполнилось ли
  действие». The method is taken from `FetchError`; for a bare error from a response body cut off midway (not wrapped in `FetchError`) and for a POST that only reads, specify it yourself: `{ isWrite: true | false }`.
- From your own API client, throw your own `Error` with the `Failure` fields (`Object.assign(this, describeFailure(error))`): it is accepted as is.
- Project codes: `declare module '@mttzzz/nuxt-stack/errors' { interface Register { errorCode: 'STALE_RECORD' } }`.
- The family: `badRequestAppError`, `unauthorizedAppError`, `forbiddenAppError`, `notFoundAppError`, `conflictAppError`,
  `validationAppError` (422), `internalAppError(logger, error, message, options)` — a 500 with `causeId`.
- **The mark promises text for a person.** A person will see English internal text put into `createAppError` with `code`.
- **`$fetch` does not set `timeout` if `signal` is passed** — in vue-query requests, set the deadline like this:
  `$fetch(url, { signal: timeoutSignal(10_000, signal) })`.
- **The browser resends a POST on its own** when the connection breaks, and `retry: 0` does not affect this. A write that must not be executed twice is protected
  only by the server: you must add a unique index or a key there.
- Cancellation is recognized by the aborted signal in `FetchError` and by vue-query's `CancelledError`. A bare `AbortError` is `network`: that is how both your own
  cancellation in the middle of a response and a body cut off in Firefox look. Check your own yourself (`signal.aborted`) before `failureText`; the same for `navigator.share` and
  a file dialog.
- Wording is taken only from a plain `Error` (`name === 'Error'`): into `TypeError` and `DOMException` Safari puts the system's words in the system's language.
  Write internal text not meant for a person in English.
- Safari: a `signal` deadline that expires **in the middle of the body** of a response arrives as a bare `AbortError` and looks like a connection break, not a `timeout`. It may return
  a truncated body without an error: check the shape and throw `MalformedResponseError`, which counts as a break.
- `useFetch().error` is a Nuxt wrapper: a break in it looks like a 500 response. Parse the `$fetch` error.
- A download with `responseType: 'blob'`: the body of a refusal arrives as a `Blob`, and the server's text is not visible.

## Request client — `/query` (requires `@tanstack/vue-query`)

```ts
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
// app/plugins/query.client.ts
import { VueQueryPlugin } from '@tanstack/vue-query'

export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  const queryClient = createQueryClient({
    staleTime: 0,
    refetchOnReturn: 30_000,
    onUnauthorized: () => signOutTab(),
    onReadFailure: (report) => logger.warn(`Не прочитали ${String(report.queryKey[0])}: ${report.errorMessage}`),
    onWriteFailure: (error, meta) => {
      const description = failureText(error, { fallback: 'Не удалось сохранить' })
      if (description) toast.add({ title: String(meta?.title ?? 'Ошибка'), description, color: 'error' })
    },
  })
  nuxtApp.vueApp.use(VueQueryPlugin, { queryClient })
})
```

- `staleTime` and `refetchOnReturn` are required: there is no value that is right for everyone. `refetchOnReturn` is `true` (stale ones), `false` or a threshold in ms;
  whatever `invalidateQueries` has marked is always re-read.
- With `stack.realtime` a query with `meta.live` goes by these two only while there is no live connection: [live data](realtime.md#queries-name-their-tables).
- Only reads are retried: a break, a deadline and 502–504, up to four times with pauses of 1–2–4–8 s and jitter; with `retries: 0` the button decides. Writes are not
  retried. A query's own limit: `retry: (count, error) => count < 2 && shouldRetry(count, error)`.
- Without a network, reads and writes fail immediately: a write is not queued and does not go out later on its own, and a failed read is re-read when the network is back.
  The `isPaused` state without a network no longer occurs — look at `describeFailure(error).offline`. It answers the question "is there a network now", not
  "was there one at the moment of the failure": parse the error once, in a `computed` derived from it, otherwise a template re-rendered after the network returns will get a different answer.
- `onReadFailure` — only failures without a response (a response with a code has already been seen by the server), once per 10 minutes per query, silent with no observers and without a network.
  It receives strings, not an `Error`.
- Your own API client — `statusOf(error)`: the response code, `0` — no response, `undefined` — not a call failure.
- `defaultOptions` — everything else from vue-query; `retry`, `networkMode`, `staleTime`, `refetchOnWindowFocus` and `refetchOnReconnect` are set by the
  package. Do not set `refetchOnReconnect: false` in an individual query either: one that failed without a network will stay with the error.
- `readAfterWrite(queryClient, queryKey)` — re-read after a write: a read started before it will not win.
- `invalidateQueries` in the middle of the first load is not lost: the response collected before the change is shown, and the read runs once more. vue-query on its own would have attached
  the change to the read in flight and considered its response fresh. `refetchQueries` and `refetch` make no such promise: signal someone else's change by marking the query stale (`invalidateQueries`).
- `useAnswered(...queries)` — a ref that becomes `true` at the first answer of every read, a failure among them, and stays so: for a page laid out by what several reads
  bring. `isPending` comes back at each new attempt of a read without data and would take the page away.
- `readStateOf(query, words)` — `{ isLoading }` or `{ failure: { text, retry } }` of a read without data, never neither: for a section of `/profile` and any place that
  must not fall silent between the attempts of an outage.
- `retryRead(() => $fetch(url), { signal, retries })` — the same retry for reads outside vue-query; it waits for a visible tab and for the network.
  `onUnauthorized` knows nothing about such reads.

## Strip about a failed read

The server is down, but the page says «Заказы не найдены»: nobody read the query's `error`. So under every `UDashboardNavbar` the module itself puts
a strip «Не удалось загрузить данные» with a «Повторить» button. If another read succeeded — «Часть данных не загрузилась». If there is data on screen but
it has stopped updating — «Данные не обновляются с 12:40». Pages need no changes.

- It speaks about the queries on screen made by the client from `createQueryClient`, and about the results of `useSelectSearch`, and only when the server or the
  connection is to blame: 5xx, a timeout, a dropped connection, an error in the read code. A refusal on the merits (403, 404) is not cured by retrying: the wording for it belongs to the page.
- **Does not wait for the retries to end.** If the first failure has already happened and there is no data, it says so after three seconds. If there is no failure but the server is silent for ten seconds — «Сервер
  отвечает дольше обычного»: it does not abort such a request by itself, and «Повторить» sends it again.
- **After a refusal it asks on its own:** after half a minute, then less and less often, down to once every five minutes. If its previous request has gone silent, it aborts it and sends
  a new one. This holds for every read on the screen that an outage has left without an answer, also when the strip itself is silent: the page has named the failure
  through `failureText`, or the query carries `ownFailure`.
- A page that showed the error through `failureText` will not hear about it a second time. If you report it in your own words bypassing `failureText`, or the read is
  unimportant (a counter in the menu) — `meta: { ownFailure: true }` on the query, `ownFailure: true` on the select.
- The strip trusts the call to `failureText`, not whether the words are visible. Compute them only where you will show them: `error && !data`. A `computed` that
  calls it on any error but renders below the screen or nowhere will silence the strip, and the person will see nothing.
- A read the page waits for must not carry `ownFailure`, even an unimportant one: «Повторить» re-reads only what the strip counts, and the page would
  stay on its placeholders. If the page waits for it only at first, make the mark reactive: `meta: { ownFailure: isShown }`.
- Do not mark with `ownFailure` an error panel that you render only when there is no data: let it take its words from `failureText`. With the mark the strip would also stay silent
  when there is data on screen but it is stale, and nobody would say so.
- Your own panel will replace the strip when the retries run out: two looks for one failure. So that only the strip speaks about the server and the connection, show the panel
  for a refusal on the merits: `v-if="error && !isOutage(error)"`, `isOutage` is from `/errors`. Where the strip is not visible — in an open modal and on a page
  without a header — keep the panel for all errors.
- **Show the placeholder while there is no data, not while the request is in flight:** `v-else-if="!data"`, not `isPending`. If the read failed, there is no request any more, and
  the next branch will say «Заказов нет» under the strip. Previously an error panel covered this spot, so the tests are silent: check the page with
  a 500 response.
- The `#empty` slot of a `UTable` must always render an element. When only `v-if` branches are left there and none fits an outage, Nuxt UI writes its own «Нет
  данных» under the strip: end the branches with `<div v-else />`.
- `placeholderData: keepPreviousData` brings the previous numbers back with every retry after a failure, now under the new period: the status is `pending`
  again and `failureReason` is cleared. Drop the placeholder until an answer comes: `failureReason !== null || errorUpdatedAt > dataUpdatedAt`.
- Mark with `ownFailure` an unimportant read that is on every page (menu, profile, counter), even if it does not fail: otherwise the strip
  will say «Часть данных не загрузилась» when nothing on the page has loaded.
- `meta` applies where it is set: to the `useQuery` with its own mark, not to everyone who reads the same key. The counter in the menu stays silent, while the tab that
  actually shows this data does not.
- The words "nothing found" under the strip contradict it: show them only when a response has arrived. Rows given to a `UTable` as
  `undefined` do not keep it silent: it takes them for an empty list and writes «Нет данных». So does a slot `#empty` that renders nothing, and
  `USelectMenu` and `UInputMenu` do the same: put an element there (`<div v-else />`).
- In a layout without `UDashboardNavbar`, you must place the strip yourself, under the layout's own header: `import ReadNotice from '@mttzzz/nuxt-stack/query/notice'`. Place it outside
  the "there is data" branch: next to the loading placeholders it speaks about a server that is silent. The `readNotice` guard will not let you forget the strip, but it does not
  see the placement.
- If a screen waits for fresh data although the previous data is in the cache (`refetchOnMount: 'always'` and a placeholder until `isFetchedAfterMount`), the strip will report a slow
  response to it too.
- With several headers on a page there is one strip, in the first visible one.
- A `useInfiniteRows` table: the strip speaks about the first load, about the next page and about a failed silent update (`refreshHead` on an event). Show your own
  panel under the table only for a refusal on the merits: `list.failure.value && !isOutage(list.failure.value)`. The strip does not concern writes: that is what
  `onWriteFailure` is for.
- [`DataTable`](tables.md#the-list-table) leaves an outage to the strip and names a refusal on the merits itself. In a modal, on a page without the
  strip or in a project without `createQueryClient`, pass `ownFailure: true` to `useList`.
- Hand a read of your own store, outside vue-query and `/tables`, to the strip yourself, inside `setup` or your own effect scope:

  ```ts
  import { watchDirectRead } from '@mttzzz/nuxt-stack/query'

  watchDirectRead({
    error: () => failed.value, // hold it until a response, not until a new attempt: otherwise the strip blinks
    hasData: () => items.value.length > 0,
    retry: () => load(),
  })
  ```

  If there is data on screen but it has stopped updating, also pass `staleSince: () => loadedAt.value`. If the read retries by itself or may be answered slowly, add
  `asking: () => ({ since, error })` while it is under way: without it the strip learns of the failure only when the read has given up. `retry` gets `true`
  when a person asks or the network is back: cut the attempt that hangs then.

## `$fetch` without retries

ofetch itself retries a GET on a dropped connection and on 408, 409, 425, 429, 500, 502–504: on top of the client's retries this means duplicate requests. The module sets `retry: 0`
on the app's `$fetch`, both in the browser and during render. `retry` in a call takes precedence; `import { $fetch } from 'ofetch'` does not change. To keep the retries, use
`stack.keepFetchRetry: true`. If a new Nuxt version creates `$fetch` differently, the build will fail rather than stay silent. Reads with `retry: false` in the
vue-query settings were retried only by `$fetch`: now nothing retries them.
