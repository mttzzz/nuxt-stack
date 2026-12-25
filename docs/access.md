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

Anything open to someone it should not be fails the test with a list — the role, the endpoint, what happened and whose record. The table is
needed just then, so it is written to a file the error names:

```
Rights are not as declared:
  ✖ manager: POST /api/users/:id/ban (администратор филиала) — changed users (banned)
  ✖ master: GET /api/clients/:id (foreign) — let in: 200
  ✖ master: PATCH /api/clients/:id (foreign) — answered 403 but changed clients (name)
  ✖ master: POST /api/clients/:id/files (fileUrl=foreign) — stored the address of a foreign file: added a row to files
The table: .tmp/access-table.txt
```

Остальное — таблица в `__snapshots__`, по строке на ручку. Права сменились — строка видна в диффе, и новую таблицу записывают осознанно:
`bun test … --update-snapshots`.

```
Endpoints 78, not checked 3, without a valid request 4, fields not described 2

GET /api/clients — open: all; userId=foreign, shows foreign: admin
GET /api/clients/:id — own: master, admin; foreign, shows phone: admin
PATCH /api/clients/:id — own: master, admin; foreign: admin; branchId=foreign: nobody; not described: supplierId
POST /api/clients/:id/close — own: master, admin; foreign: master?409, admin?409
POST /api/invoices — open: admin?400; no valid request: 400 "unp: Девять цифр"
POST /api/sync — not checked: ходит в чужую службу
```

- **own, foreign** or your label — whose record stands in the address, **`field=foreign`** — the same in the body or in the query, **shows** —
  a stranger the role saw without asking. After the colon — who was let in; **nobody** — checked and closed.
- **`master?409`** — refused for something else than rights, so whether it would let in is unknown. Name a record in another state for this
  endpoint (`params`) or write a test of your own.
- **`admin?200`** — answered as about a record that is not there: closed, or nothing to show. Give the foreign record the content of your own.
- **no valid request** — only the right to the endpoint itself was checked: `admin?400` got as far as the body, the others were stopped before
  it. To check the records too, put the body into `bodies`. A 404 is unclear there too (`guest?404`): it may be about a file the stand does
  not have.
- **not checked** — and why.
- **not described** — the field looks like an id or a file, but there is no record for it, or the schema did not take your own one. A foreign
  one would then be refused for its form, and that says nothing about rights.

## Записи и роли

- **Вид записи узнаётся по имени.** `client` — это `:id` после `/clients/` и `/my-clients/`, `clientId`, `toClientId`, `clientIds`. Длинное имя
  точнее: `projectStatus` не путается со `status`.
- **Одна своя, остальные чужие.** `foreign` — из другого мира, свой ярлык — для тех, кто рядом, но старше: администратор филиала, владелец.
- **`reads` и `writes`** — ярлыки, которые роли положены: видеть или видеть и менять. `foreign` там стоит у того, кому открыто всё.
- На старшего в теле сослаться можно: отдать ему своего клиента — не находка. На `foreign` — нельзя.
- **Адрес чужого файла не вправе принять никто,** и администратор тоже: удалят запись — сотрут чужой файл.
- **Personal fields** get values of the table's own for the time of the walk, different for every person, and are looked for in the answers
  whatever a field is called there. The table knows them in the tables where a person is the primary key. A copy elsewhere is named with the
  column that makes its row a person's — of the same table holding the person's id, or of the people's table holding the row's key:

  ```ts
  personal: {
    phone: ['admin'],
    email: {
      roles: ['admin'],
      also: { 'crm.users.email': 'users.crm_user_id', 'duty.email': 'duty.user_id' },
    },
  },
  ```

- `buttons: { canBan: 'POST /api/users/:id/ban' }` — признак, который приходит вместе с записью ([docs/people.md](people.md#ручка-и-кнопка)),
  и его ручка. Признаки `can…`, которых тут нет, перечислит сама таблица.
- A button that is one field of a wider route: `canSetStatus: { route: 'PATCH /api/clients/:id', body: { statusId: 'new' } }`. The table sends
  the route's requests once more with that field and compares the button with those. A record that already holds what the body sets
  is left out: setting it again changes nothing, whoever asks.
- **Extra labels of `files`** count like record labels: a role that may change a record holding such a file lists the label in `writes`, one
  that may only see it — in `reads`.
- **`links: ['website', 'feedbackUrl']`** — fields with a plain link. Any other `…Url`, `image` or `file` is taken for a stored file; a `…Key`
  only after a word that says so (`fileKey`, `storageKey`, `pdfKey`), so `apiKey` is not one.
- **`params`** names the records of the path for one endpoint, by the parameter's name: `{ 'POST /api/payments/:id/link': { id: fresh } }`.
  What is named replaces the records of the kind label by label (a string is the own record), and the own record there is no stranger, even if
  it carries a label elsewhere.
- **Oneself is never "another's"** — except where `self: ['POST /api/users/:id/ban']` says so: the table sends these with the caller's own id
  in place of a person's, in the address or in the body, and expects a refusal (`self: nobody`). A person is anyone in the table whose
  key holds all of `people`, signed in by the test or not.
- **The library's select** is also asked with `selectedIds` of a foreign record. The kind is the one the route names, or the one whose own
  record it answers with; `not described: selectedIds` — none of the described kinds.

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

`skip` — what not to call, with the reason:

```ts
skip: { 'POST /api/sync': 'ходит в чужую службу' },
```

## Open on purpose

`allowed` says what of a stranger's is meant to be open: to whom, and why. A permit covers only the roles it names, only the records whose
labels it names (`foreign` when it names none) and only one thing about the endpoint — the record asked for, or, after a space, a field: of the
body or the query, a personal one, a secret column, a button.

```ts
allowed: {
  // masters and the guest open a stranger's card: it is shared by a link
  'GET /api/cards/:id': { roles: ['guest', 'master'], reason: 'the client opens the card by a link' },
  // and see the master's phone on it — a field of its own
  'GET /api/cards/:id phone': { roles: ['guest'], reason: 'the client calls the master' },
  // others than `foreign` are named: the branch administrator here
  'POST /api/users/:id/ban': { roles: ['manager'], labels: ['администратор филиала'], reason: '…' },
  // an action on oneself that `self` would otherwise forbid
  'POST /api/users/:id/demote': { roles: ['admin'], labels: ['self'], reason: '…' },
},
```

A second stranger in the same answer — a colleague's e-mail in a card open to all who see every card — stays a finding. A permit, or a role or
a label in it, that covers nothing is an error: `allowed: "GET /api/cards/:id" — extra role manager`. Roles that may see or change some records
everywhere get `reads` and `writes` instead. The type of a permit is `AccessPermit`.

## Secrets

`secrets: ['users.password_hash', 'sip_accounts.password']` — columns whose values no answer may carry, not even to the owner of the row.
`table.column` as the database has them (camelCase is understood; a table outside `public` with its schema). The table looks for the **value**,
whatever the answer calls it:

- what stands in the column in any row (the first thousand); in `json` and `jsonb` every string and number inside;
- what the request itself writes there — a saved key echoed back;
- in every answer: refusals, redirect addresses and text that is not JSON too.

A column holding anything is only read, never changed — `sessions.token` signs nobody out; only a column empty in every row is marked. The
values are never put into a request, so do not list them in `records`: records are sent. A row often leaks only where its own id is asked
for, so give `records` the foreign record of a neighbour that holds secrets.

A finding names the role, the endpoint and the column, never the value: `✖ manager: GET /api/organizations/:id — shows banks.api_key`.
A value from the caller's cookie is theirs already (Better Auth answers with their own session token). An intended answer is a permit, the
column after a space: `'GET /api/phone sip_accounts.password': { roles: ['manager'], reason: 'the softphone registers with it' }`.

What proves nothing is said out loud:

- a column holding nothing of four characters or more is an error. A column empty in every row gets a mark in each row for the run, unless a
  key, a check or its type refuses; an empty table gets nothing. Do not name an empty column the server acts on;
- a column none of whose records any answer names — by its value or by the row's primary key, the caller's own session aside — is listed above
  the table: `Secrets not checked, … sip_accounts.password`. Give the stand a record that somebody's list shows. A key shorter than four
  characters does not count.

A secret mostly gets into an answer with a whole row: name `columns` in every relation of `db.query` and the fields in every `.returning()`.

## Насколько верить

| In the table            | How it is known                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| changed, deleted, added | from the journal of the database: a trigger on every table. The status of the answer is moot      |
| let in: 200             | the answer differs from one about a record that is not there. An empty list is no finding         |
| accepted a foreign file | from the journal; no trace in the database — from the answer being no refusal                     |
| a refusal               | 401, 403, 404; in a field of the body — any 4xx: with your own record in it the body went through |
| `role?…`, not checked   | nothing is known                                                                                  |

Чего таблица не видит:

- **Память сервера:** база возвращается, а то, что сервер о ней запомнил, — нет. Если после выдачи прав он тут же перечитывает их в кеш, такую
  ручку — в `skip`. Очереди `/jobs` учтены: возвращаются только сами задачи.
- **`GET`, который пишет:** чтения идут разом, и чью строку записал какой из них, не понять.
- **Работу после ответа** (`waitUntil`, задача из очереди): строку в очереди видно, а что сделает задача — нет.
- **Storage, Redis, other services:** only the database is restored. An object a `DELETE` erased from the storage stays erased, so give the
  table records whose files no other test needs. What is outside is stubbed on the stand anyway; the rest goes to `skip`.
- **Право на отдельное поле** — роль, скидку: необязательные поля уходят, только если похожи на id или файл. Впишите их в `bodies`.
- **Unknown read parameters:** checked are those named like a column of the database that change the answer, and `selectedIds` of the
  library's select. Only text and JSON answers are compared: an export or a picture may carry the moment it was made, so name its
  parameters in `bodies`.
- **Поля в `FormData`,** вебсокеты, потоки.
- **Личное поле в другом виде:** телефон, который сервер отформатировал.
- **An id shorter than four characters** in answers and in database rows: they are full of such numbers. In an address or a described field it is
  checked like any other, but the finding reads "let in: 200" instead of naming the table.
- **Свою запись в чужом состоянии:** одна запись вида — одно состояние.

## Стенд

- Запросы настоящие, поэтому нужна тестовая база (`…_dev`, `…_test`, `…_w<N>`) и вход в неё суперпользователем, как на стенде и в CI.
- После каждой записи база возвращается к прежнему — вместе с тем, что в ту же минуту записал другой тест. Файлу с таблицей нужен свой черёд:
  `--parallel=1`, как у интеграционных тестов.
- Ручка с пределом запросов ответит 429, и в таблице будет `роль?429`.
