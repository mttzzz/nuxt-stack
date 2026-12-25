# Ошибки запросов и клиент vue-query

## Ошибки запросов — `/errors`, `/errors/server`

Разбор сбоя запроса и отказы сервера с одним договором: `createAppError` метит ответ `data.code`, и браузер верит, что текст написан для
человека. Пакет ничего не показывает сам — отдаёт вид сбоя и текст.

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

const text = failureText(error, { fallback: 'Не удалось сохранить' }) // undefined — отмена, показывать нечего
```

`describeFailure(error)` — `{ kind, status?, code?, details?, data?, text?, isOutcomeUnknown, offline, cause }`. Порядок слов: `codes` → текст
нашего сервера (с меткой `data.code` или по-русски, иначе первая русская подсказка проверки) или своего `throw new Error('…')` по-русски →
текст вида → `fallback`. JSON-список zod из `message` (`schema.parse` в `readValidatedBody`, `message: error.message`) человеку не
показывается: из него берётся та же подсказка.

| `kind`         | Когда                                      | Слова без словаря проекта                           |
| -------------- | ------------------------------------------ | --------------------------------------------------- |
| `aborted`      | отменили сами: сигнал запроса погашен      | нет (`undefined`)                                   |
| `network`      | ответа нет или он не доехал целиком        | «Нет связи, попробуйте ещё раз»                     |
| `timeout`      | вышел срок                                 | «Сервер не отвечает, попробуйте ещё раз»            |
| `unavailable`  | 502, 503, 504                              | «Сервис недоступен, попробуйте через минуту»        |
| `unauthorized` | 401                                        | «Сессия кончилась, войдите заново»                  |
| `forbidden`    | 403                                        | `fallback`                                          |
| `rejected`     | прочие 4xx                                 | `fallback`                                          |
| `server`       | прочие 5xx                                 | `fallback`                                          |
| `bug`          | ошибка своего кода — отправьте её в Sentry | `message` простого `Error` по-русски или `fallback` |

- `isOutcomeUnknown` — запись могла выполниться: POST без ответа или с чужим 502–504. Тогда вместо текста вида — «Неизвестно, выполнилось ли
  действие». Метод берётся из `FetchError`; у голого обрыва тела и у POST, который только читает, скажите сами: `{ isWrite: true | false }`.
- Своему клиенту API бросайте свой `Error` с полями `Failure` (`Object.assign(this, describeFailure(error))`): он принимается как есть.
- Коды проекта: `declare module '@mttzzz/nuxt-stack/errors' { interface Register { errorCode: 'STALE_RECORD' } }`.
- Семейство: `badRequestAppError`, `unauthorizedAppError`, `forbiddenAppError`, `notFoundAppError`, `conflictAppError`,
  `validationAppError` (422), `internalAppError(logger, error, message, options)` — 500 с `causeId`.
- **Метка обещает текст для человека.** Английский служебный текст в `createAppError` с `code` человек увидит.
- **`$fetch` не ставит `timeout`, если передан `signal`** — в запросах vue-query срок задают так:
  `$fetch(url, { signal: timeoutSignal(10_000, signal) })`.
- **Браузер сам переотправляет POST** при обрыве соединения, `retry: 0` этого не касается. Запись, которую нельзя выполнить дважды, защищает
  только сервер: уникальный индекс или ключ.
- Отмену узнаём по погашенному сигналу в `FetchError` и по `CancelledError` vue-query. Голый `AbortError` — `network`: так выглядит и своя
  отмена посреди ответа, и тело, оборванное в Firefox. Свою проверяйте сами (`signal.aborted`) до `failureText`; так же — `navigator.share` и
  диалог файла.
- Слова берутся только у простого `Error` (`name === 'Error'`): в `TypeError` и `DOMException` Safari кладёт слова системы на её языке.
  Служебный текст не для человека пишите по-английски.
- Safari: срок по `signal`, вышедший **посреди тела** ответа, приходит голым `AbortError` и выглядит обрывом, а не `timeout`. Обрезанное
  тело он может отдать без ошибки: проверяйте форму и бросайте `MalformedResponseError`, он считается обрывом.
- `useFetch().error` — обёртка Nuxt: обрыв в ней выглядит ответом 500. Разбирайте ошибку `$fetch`.
- Скачивание с `responseType: 'blob'`: тело отказа приходит `Blob`, и текста сервера не видно.

## Клиент запросов — `/query` (нужен `@tanstack/vue-query`)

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

- `staleTime` и `refetchOnReturn` обязательны: общего верного значения нет. `refetchOnReturn` — `true` (устаревшее), `false` или порог в мс;
  помеченное `invalidateQueries` перечитывается всегда.
- Повторяются только чтения: обрыв, срок и 502–504, до четырёх раз с паузами 1–2–4–8 с и разбросом; `retries: 0` — решает кнопка. Записи не
  повторяются. Своему запросу свой потолок: `retry: (count, error) => count < 2 && shouldRetry(count, error)`.
- Без сети чтение и запись отказывают сразу: запись не копится и не уходит потом сама, а упавшее чтение перечитывается, когда сеть вернулась.
  Состояния `isPaused` без сети больше не бывает — смотрите `describeFailure(error).offline`. Это ответ на вопрос «есть ли сеть сейчас», а не
  «была ли она в момент сбоя»: разбирайте ошибку один раз, в `computed` от неё, иначе шаблон, перерисованный после возврата сети, получит другой.
- `onReadFailure` — только сбои без ответа (ответ с кодом уже видел сервер), раз в 10 минут на запрос, без наблюдателей и без сети молчит.
  Получает строки, а не `Error`.
- Свой клиент API — `statusOf(error)`: код ответа, `0` — ответа нет, `undefined` — не сбой вызова.
- `defaultOptions` — всё остальное от vue-query; `retry`, `networkMode`, `staleTime`, `refetchOnWindowFocus` и `refetchOnReconnect` задаёт
  пакет. `refetchOnReconnect: false` не ставьте и в отдельном запросе: упавший без сети так и останется с ошибкой.
- `readAfterWrite(queryClient, queryKey)` — перечитать после записи: чтение, начатое до неё, не победит.
- `invalidateQueries` посреди первой загрузки не теряется: ответ, собранный до правки, показан, и чтение идёт ещё раз. Сам vue-query присоединил бы
  правку к идущему чтению и счёл его ответ свежим. `refetchQueries` и `refetch` такого не обещают: о чужой правке говорите пометкой.
- `retryRead(() => $fetch(url), { signal, retries })` — тот же повтор для чтений мимо vue-query; ждёт видимую вкладку и сеть.
  `onUnauthorized` о таких чтениях не знает.

## Полоска о сбое чтения

Сервер упал, а страница пишет «Заказы не найдены»: `error` запроса никто не прочёл. Поэтому под каждой `UDashboardNavbar` модуль сам ставит
полоску «Не удалось загрузить данные» с кнопкой «Повторить». Другое чтение удалось — «Часть данных не загрузилась». Данные на экране есть, но
перестали обновляться — «Данные не обновляются с 12:40». Страницы править не нужно.

- Говорит о запросах на экране, сделанных клиентом из `createQueryClient`, и о выдаче `useSelectSearch`, и только когда виноваты сервер или
  связь: 5xx, срок, обрыв, ошибка в коде чтения. Отказ по делу (403, 404) повтором не лечится: слова для него — у страницы.
- **Конца повторов не ждёт.** Первый отказ уже был, а данных нет — скажет через три секунды. Отказа нет, но сервер молчит десять секунд — «Сервер
  отвечает дольше обычного»: сама такой запрос не прерывает, а «Повторить» отправит его заново.
- **После отказа спрашивает сама:** через полминуты, потом всё реже, до раза в пять минут. Прошлый её запрос замолчал — прервёт его и отправит
  новый.
- Страница, которая показала ошибку через `failureText`, второй раз о ней не услышит. Говорите своими словами мимо `failureText` или чтение
  неважное (счётчик в меню) — `meta: { ownFailure: true }` у запроса, `ownFailure: true` у селекта.
- Полоска верит вызову `failureText`, а не тому, видны ли слова. Считайте их только там, где покажете: `error && !data`. `computed`, который
  зовёт её при любой ошибке, а рисует ниже экрана или нигде, заглушит полоску, и человек не увидит ничего.
- A read the page waits for must not carry `ownFailure`, even an unimportant one: «Повторить» re-reads only what the strip counts, and the page would
  stay on its placeholders. If the page waits for it only at first, make the mark reactive: `meta: { ownFailure: isShown }`.
- Панель ошибки, которую рисуете только без данных, `ownFailure` не помечайте: пусть берёт слова из `failureText`. С пометкой полоска промолчит и
  тогда, когда данные на экране есть, но устарели, а об этом не скажет никто.
- Своя панель сменит полоску, когда кончатся повторы: два вида одного сбоя. Чтобы о сервере и связи говорила только полоска, показывайте панель
  об отказе по делу: `v-if="error && !isOutage(error)"`, `isOutage` — из `/errors`. Там, где полоски не видно, — в открытом окне и на странице
  без шапки, — панель оставьте на все ошибки.
- **Заготовку показывайте, пока нет данных, а не пока идёт запрос:** `v-else-if="!data"`, а не `isPending`. Чтение упало — запроса уже нет, и
  следующая ветка скажет под полоской «Заказов нет». Раньше это место закрывала панель ошибки, поэтому тесты молчат: проверьте страницу с
  ответом 500.
- The `#empty` slot of a `UTable` must always render an element. When only `v-if` branches are left there and none fits an outage, Nuxt UI writes its own «Нет
  данных» under the strip: end the branches with `<div v-else />`.
- `placeholderData: keepPreviousData` brings the previous numbers back with every retry after a failure, now under the new period: the status is `pending`
  again and `failureReason` is cleared. Drop the placeholder until an answer comes: `failureReason !== null || errorUpdatedAt > dataUpdatedAt`.
- Неважное чтение, которое есть на каждой странице (меню, профиль, счётчик), пометьте `ownFailure`, даже если оно не падает: иначе полоска
  скажет «Часть данных не загрузилась», когда на странице не загрузилось ничего.
- `meta` действует у места: у `useQuery` со своей пометкой, а не у всех, кто читает тот же ключ. Счётчик в меню молчит, а вкладка, которая эти
  данные и показывает, — нет.
- Слова «ничего не найдено» под полоской с ней спорят: показывайте их, только когда ответ пришёл. Rows given to a `UTable` as
  `undefined` do not keep it silent: it takes them for an empty list and writes «Нет данных». So does a slot `#empty` that renders nothing, and
  `USelectMenu` and `UInputMenu` do the same: put an element there (`<div v-else />`).
- Каркас без `UDashboardNavbar` ставит полоску сам, под своей шапкой: `import ReadNotice from '@mttzzz/nuxt-stack/query/notice'`. Ставьте её вне
  ветки «данные есть»: рядом с заготовками загрузки она говорит о сервере, который молчит. Забыть полоску не даст гард `readNotice`, а места он
  не видит.
- Экран ждёт свежих данных, хотя прежние в кеше (`refetchOnMount: 'always'` и заготовка до `isFetchedAfterMount`), — полоска скажет о долгом
  ответе и ему.
- Шапок на странице несколько — полоска одна, в первой видимой.
- Таблица `useInfiniteRows`: полоска говорит о первой загрузке, о следующей странице и об упавшем тихом обновлении (`refreshHead` по событию). Свою
  панель под таблицей покажите только об отказе по делу: `list.failure.value && !isOutage(list.failure.value)`. Записей полоска не касается: там
  `onWriteFailure`.
- [`DataTable`](tables.md#таблица-списка) leaves an outage to the strip and names a refusal on the merits itself. In a modal, on a page without the
  strip or in a project without `createQueryClient`, pass `ownFailure: true` to `useList`.
- Чтение своего хранилища, мимо vue-query и `/tables`, отдайте ей сами, внутри `setup` или своей области эффектов:

  ```ts
  import { watchDirectRead } from '@mttzzz/nuxt-stack/query'

  watchDirectRead({
    error: () => failed.value, // держите до ответа, а не до новой попытки: иначе полоска мигает
    hasData: () => items.value.length > 0,
    retry: () => load(),
  })
  ```

  Данные на экране есть, но перестали обновляться — ещё `staleSince: () => loadedAt.value`. If the read retries by itself or may be answered slowly, add
  `asking: () => ({ since, error })` while it is under way: without it the strip learns of the failure only when the read has given up. `retry` gets `true`
  when a person asks or the network is back: cut the attempt that hangs then.

## `$fetch` без повторов

ofetch сам повторяет GET при обрыве и 408, 409, 425, 429, 500, 502–504: поверх повторов клиента это двойные запросы. Модуль ставит `retry: 0`
`$fetch` приложения — в браузере и на рендере. `retry` в вызове главнее; `import { $fetch } from 'ofetch'` не меняется. Оставить повторы —
`stack.keepFetchRetry: true`. Если в новой версии Nuxt `$fetch` создаётся иначе, сборка упадёт, а не промолчит. Чтения с `retry: false` в
настройках vue-query повторял только `$fetch`: теперь их не повторяет никто.
