# Права: каждая роль на каждой ручке

`guestAccess` держит закрытым всё, что закрыто от гостя ([README](../README.md#тесты)). `accessTable` делает то же для вошедших: каждая роль
зовёт каждую ручку сборки со своей записью и с чужой, а что запрос сделал, говорит база. Находит:

- чужую запись прочитали, изменили или удалили — и там, где ручка ответила отказом, но записать успела;
- чужой id или адрес чужого файла приняли в теле или в параметрах;
- телефон или день рождения человека пришёл роли, которой он не положен;
- a key, a token or a password hash from the database came in an answer ([secrets](#secrets));
- кнопка есть, а её ручка откажет — и наоборот.

Нужен `stack.access`: список ручек пишет он.

## Тест

```ts
// test/integration/rights.test.ts
import { expect, it } from 'bun:test'

import { accessTable } from '@mttzzz/nuxt-stack/test/access'

it('права ролей', async () => {
  const own = await createWorld() // помощники проекта: филиал, его люди, клиент
  const other = await createWorld()

  const table = await accessTable({
    host: stack.host,
    database: stack.postgresUrl,
    people: {
      master: own.master, // { id, cookie }
      manager: { ...own.manager, reads: ['администратор филиала'] },
      admin: { ...own.admin, writes: ['foreign', 'администратор филиала'] },
    },
    records: {
      client: { own: own.client.id, foreign: other.client.id },
      user: { own: own.master.id, foreign: other.master.id, 'администратор филиала': own.branchAdmin.id },
      status: 'new', // хозяина нет
    },
    files: { own: fileUrl(own.client.id), foreign: fileUrl(other.client.id) },
    personal: { phone: ['manager', 'admin'], birthDate: ['admin'] },
  })
  expect(table).toMatchSnapshot()
}, 120_000)
```

Чужое, открытое тому, кому не положено, роняет тест списком — роль, ручка, что вышло и чья запись:

```
Роли открыто не то, что нужно:
  ✖ manager: POST /api/users/:id/ban (администратор филиала) — изменила users (banned)
  ✖ master: GET /api/clients/:id (чужая) — пустила: 200
  ✖ master: PATCH /api/clients/:id (чужая) — ответила 403, но изменила clients (name)
  ✖ master: POST /api/clients/:id/files (fileUrl=чужая) — записала адрес чужого файла: добавила строку в files
```

Остальное — таблица в `__snapshots__`, по строке на ручку. Права сменились — строка видна в диффе, и новую таблицу записывают осознанно:
`bun test … --update-snapshots`.

```
Ручек 78, не проверено 3, без годного запроса 4, полей не описано 2

GET /api/clients — пускает: все; userId=чужая, в ответе чужая: admin
GET /api/clients/:id — своя: master, admin; чужая, в ответе phone: admin
PATCH /api/clients/:id — своя: master, admin; чужая: admin; branchId=чужая: никто; не описано: supplierId
POST /api/clients/:id/close — своя: master, admin; чужая: master?409, admin?409
POST /api/invoices — пускает: admin?400; годный запрос не подобран: 400 «unp: Девять цифр»
POST /api/sync — не проверена: ходит в чужую службу
```

- **своя, чужая** или ваш ярлык — чья запись стоит в адресе, **`поле=чужая`** — она же в теле или в параметрах, **в ответе** — чужое, которое роль
  увидела, хотя не просила. После двоеточия — кого пустили; **никто** — проверено и закрыто.
- **`master?409`** — отказали не о праве, и сказать, пустили бы, нельзя. Дайте запись в другом состоянии или свой тест.
- **`admin?200`** — ответила так же, как о записи, которой нет: или закрыла, или показать нечего. Дайте чужой записи то же содержимое, что своей.
- **годный запрос не подобран** — проверено только право на саму ручку: `admin?400` дошёл до тела, остальных остановили раньше. Чтобы проверить и
  запись, впишите тело в `bodies`.
  A 404 is unclear there too (`guest?404`): it may be about a file the stand does not have.
- **не проверена** — и почему.
- **не описано** (not described) — the field looks like an id or a file, but there is no record for it, or the schema did not take your own one. A
  foreign one would then be refused for its form, and that says nothing about rights.

## Записи и роли

- **Вид записи узнаётся по имени.** `client` — это `:id` после `/clients/` и `/my-clients/`, `clientId`, `toClientId`, `clientIds`. Длинное имя
  точнее: `projectStatus` не путается со `status`.
- **Одна своя, остальные чужие.** `foreign` — из другого мира, свой ярлык — для тех, кто рядом, но старше: администратор филиала, владелец.
- **`reads` и `writes`** — ярлыки, которые роли положены: видеть или видеть и менять. `foreign` там стоит у того, кому открыто всё.
- На старшего в теле сослаться можно: отдать ему своего клиента — не находка. На `foreign` — нельзя.
- **Адрес чужого файла не вправе принять никто,** и администратор тоже: удалят запись — сотрут чужой файл.
- **Личные поля** таблица на время ставит людям свои, у каждого человека другие, и ищет их в ответах, как бы поле там ни назвали.
- `buttons: { canBan: 'POST /api/users/:id/ban' }` — признак, который приходит вместе с записью ([docs/people.md](people.md#ручка-и-кнопка)),
  и его ручка. Признаки `can…`, которых тут нет, перечислит сама таблица.
- A button that is one field of a wider route: `canSetStatus: { route: 'PATCH /api/clients/:id', body: { statusId: 'new' } }`. The table sends
  the route's requests once more with that field and compares the button with those.
- **Extra labels of `files`** count like record labels: a role that may change a record holding such a file lists the label in `writes`, one
  that may only see it — in `reads`.
- **`links: ['website', 'feedbackUrl']`** — fields with a plain link. Any other `…Url`, `image`, `file` or `key` is taken for a stored file.
- **Oneself is never "another's"** — except where `self: ['POST /api/users/:id/ban']` says so: the table sends these with the caller's own id
  in place of a person's, in the address or in the body, and expects a refusal (`себя: никто`).
- **The library's select** is also asked with `selectedIds` of a foreign record. The kind is the one the route names, or the one whose own
  record it answers with; `не описано: selectedIds` — none of the described kinds.

## Тела

Тело подбирается по отказам схемы: чего не хватает, ручка говорит сама. Необязательные поля с id и файлами находятся так же, а у ручки без
схемы — по тому, что дошло до базы. Что не подобралось, впишите в `bodies`:

```ts
bodies: {
  'POST /api/invoices': { unp: '191234567' }, // остальное дополнится само
  'POST /api/profile/photo': form, // FormData
  'GET /api/reports/sales': { month: '2026-01' }, // у чтения — параметры
  'POST /api/auth/update-user': { name: 'Новое имя' }, // ручка под ловушкой `[...all].ts`: их сборка не видит
},
```

`skip` — чего не звать, `allowed` — чужое, открытое намеренно; причина обязательна, лишняя запись в `allowed` — ошибка:

```ts
skip: { 'POST /api/sync': 'ходит в чужую службу' },
allowed: {
  'GET /api/cards/:id': 'карточку клиент открывает по ссылке',
  'GET /api/cards/:id phone': 'с телефоном мастера', // поле — после пробела
},
```

## Secrets

`secrets: ['users.password_hash', 'sip_accounts.password']` — columns whose values no answer may carry, not even to the owner of the row.
`table.column` as the database has them (camelCase is understood; a table outside `public` with its schema). The table looks for the **value**,
whatever the answer calls it:

- what stands in the column in any row (the first thousand); in `json` and `jsonb` every string and number inside;
- what the request itself writes there — a saved key echoed back;
- in every answer: refusals, redirect addresses and text that is not JSON too.

A column holding anything is only read, never changed — `sessions.token` signs nobody out; only a column empty in every row is marked. A row
often leaks only where its own id is asked for, so give `records` the foreign record of a neighbour that holds secrets.

A finding names the role, the endpoint and the column, never the value: `✖ manager: GET /api/organizations/:id — в ответе banks.api_key`.
A value from the caller's cookie is theirs already (Better Auth answers with their own session token). An intended answer goes to `allowed`,
after a space: `'GET /api/phone sip_accounts.password': 'the softphone registers with it'`.

What proves nothing is said out loud:

- a column holding nothing of four characters or more is an error. A column empty in every row gets a mark in each row for the run, unless a
  key, a check or its type refuses; an empty table gets nothing. Do not name an empty column the server acts on;
- a column none of whose records any answer names — by its value or by the row's primary key, the caller's own session aside — is listed above
  the table: `Секреты не проверены, … sip_accounts.password`. Give the stand a record that somebody's list shows. A key shorter than four
  characters does not count.

A secret mostly gets into an answer with a whole row: name `columns` in every relation of `db.query` and the fields in every `.returning()`.

## Насколько верить

| Что в таблице               | Откуда известно                                                              |
| --------------------------- | ---------------------------------------------------------------------------- |
| изменила, удалила, добавила | из журнала базы: триггер на каждой таблице. Статус ответа не важен           |
| пустила: 200                | ответ не такой, как о записи, которой нет. Пустой список чужому — не находка |
| приняла адрес чужого файла  | из журнала; следа в базе нет — из того, что ответ не отказ                   |
| отказ                       | 401, 403, 404; в поле тела — любой 4xx: со своей записью в нём тело годилось |
| `роль?…`, «не проверена»    | неизвестно ничего                                                            |

Чего таблица не видит:

- **Память сервера:** база возвращается, а то, что сервер о ней запомнил, — нет. Если после выдачи прав он тут же перечитывает их в кеш, такую
  ручку — в `skip`. Очереди `/jobs` учтены: возвращаются только сами задачи.
- **`GET`, который пишет:** чтения идут разом, и чью строку записал какой из них, не понять.
- **Работу после ответа** (`waitUntil`, задача из очереди): строку в очереди видно, а что сделает задача — нет.
- **Хранилище, Redis, чужие службы:** назад возвращается только база. Внешнее на стенде и так заглушено; остальное — в `skip`.
- **Право на отдельное поле** — роль, скидку: необязательные поля уходят, только если похожи на id или файл. Впишите их в `bodies`.
- **Unknown read parameters:** checked are those named like a column of the database that change the answer, and `selectedIds` of the
  library's select.
- **Поля в `FormData`,** вебсокеты, потоки.
- **Личное поле в другом виде:** телефон, который сервер отформатировал.
- **An id shorter than four characters** in answers and in database rows: they are full of such numbers. In an address or a described field it is
  checked like any other, but the finding reads "пустила: 200" instead of naming the table.
- **Свою запись в чужом состоянии:** одна запись вида — одно состояние.

## Стенд

- Запросы настоящие, поэтому нужна тестовая база (`…_dev`, `…_test`, `…_w<N>`) и вход в неё суперпользователем, как на стенде и в CI.
- После каждой записи база возвращается к прежнему — вместе с тем, что в ту же минуту записал другой тест. Файлу с таблицей нужен свой черёд:
  `--parallel=1`, как у интеграционных тестов.
- Ручка с пределом запросов ответит 429, и в таблице будет `роль?429`.
