# Permissions: every role on every endpoint

`guestAccess` keeps closed everything that is closed to a guest ([README](../README.md#tests)). `accessTable` does the same for signed-in users: every role
calls every endpoint of the build with its own record and with someone else's, and the database tells what the request did. It finds:

- someone else's record was read, changed or deleted — also where the endpoint answered with a refusal but had already written;
- someone else's id or the address of someone else's file was accepted in the body or in the parameters;
- a person's phone or birthday reached a role that is not entitled to it;
- a key, a token or a password hash from the database came in an answer ([secrets](#secrets));
- there is a button but its endpoint refuses — and the reverse.

`stack.access` is required: it writes the list of endpoints.

## Test

```ts
// test/integration/rights.test.ts
import { expect, it } from 'bun:test'

import { accessTable } from '@mttzzz/nuxt-stack/test/access'

it('права ролей', async () => {
  const own = await createWorld() // project helpers: a branch, its people, a client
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
      status: 'new', // no owner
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

The rest is the table in `__snapshots__`, one line per endpoint. When rights change, the line shows in the diff, and you must record the new table yourself, as a deliberate step:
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

## Records and roles

- **A record's kind is recognised by its name.** `client` is `:id` after `/clients/` and `/my-clients/`, `clientId`, `toClientId`, `clientIds`. A long name
  is more precise: `projectStatus` is not confused with `status`.
- **One your own, the rest other people's.** `foreign` is from another world, a separate label of their own is for those who are nearby but senior: the branch administrator, the owner.
- **`reads` and `writes`** are the labels a role is entitled to: to see, or to see and change. `foreign` stands there for whoever has everything open.
- A senior may be referenced in the body: handing them your own client is not a finding. A `foreign` one may not.
- **Nobody may accept the address of another's file,** the administrator included: deleting the record would erase someone else's file.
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

- `buttons: { canBan: 'POST /api/users/:id/ban' }` — a flag that comes along with the record ([docs/people.md](people.md#endpoint-and-button)),
  and its endpoint. The `can…` flags that are not listed here the table will list itself.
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

## The package's own parts

The routes of `/avatars` and `/voice` need nothing: the table knows their records and bodies, puts a picture, messages, files and a launch of
its own into their tables for the run, and takes them away with everything else.

- `/api/avatars/of/:owner` takes the records of `user` — else of the first kind whose own and `foreign` records are rows of the people's
  table — with all their labels, so `mayEdit` is checked like any other right: a role that may change another's picture lists the label in
  `writes`. A picture is seen by every signed-in person, so `/api/avatars/:file` asks for one.
- A message and a file of `/voice` are one's own for each role, another person's for everyone; those who answer (`GET /api/voice/inbox`
  lets them in) may read anyone's file. The team's routes take any message. Without a storage on the stand, the routes of files answer 404.
- `PUT /api/voice/relay` is not called.

What the project writes about such a route — `params`, `bodies`, `skip` — still wins.

## Bodies

The body is put together from the schema's refusals: the endpoint itself says what is missing. Optional fields with ids and files are found the same way, and for an endpoint without
a schema — by what reached the database. What could not be put together, write into `bodies`:

```ts
bodies: {
  'POST /api/invoices': { unp: '191234567' }, // the rest is filled in automatically
  'POST /api/profile/photo': form, // FormData
  'PUT /api/profile/signature': new Blob([png], { type: 'image/png' }), // bytes; a `Uint8Array` goes as `application/octet-stream`
  'GET /api/reports/sales': { month: '2026-01' }, // for a read — parameters
  'POST /api/auth/update-user': { name: 'Новое имя' }, // an endpoint under the `[...all].ts` catch-all: the build does not see them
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

## How far to trust it

| In the table            | How it is known                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| changed, deleted, added | from the journal of the database: a trigger on every table. The status of the answer is moot      |
| let in: 200             | the answer differs from one about a record that is not there. An empty list is no finding         |
| accepted a foreign file | from the journal; no trace in the database — from the answer being no refusal                     |
| a refusal               | 401, 403, 404; in a field of the body — any 4xx: with your own record in it the body went through |
| `role?…`, not checked   | nothing is known                                                                                  |

What the table does not see:

- **Server memory:** the database is restored, but what the server remembered about it is not. If after granting rights it immediately re-reads
  them into a cache, put such an endpoint in `skip`. The `/jobs` queues are accounted for: only the jobs themselves are restored.
- **A `GET` that writes:** reads run in parallel, and there is no telling which of them wrote whose row.
- **Work after the response** (`waitUntil`, a job from the queue): the row in the queue is visible, but what the job will do is not.
- **Storage, Redis, other services:** only the database is restored. An object a `DELETE` erased from the storage stays erased, so give the
  table records whose files no other test needs. What is outside is stubbed on the stand anyway; the rest goes to `skip`.
- **Permission for a single field** — a role, a discount: optional fields are omitted unless they look like an id or a file. Add them to `bodies`.
- **Unknown read parameters:** checked are those named like a column of the database that change the answer, and `selectedIds` of the
  library's select. Only text and JSON answers are compared: an export or a picture may carry the moment it was made, so name its
  parameters in `bodies`.
- **Fields in `FormData`,** websockets, streams.
- **A personal field in another form:** a phone number that the server has formatted.
- **An id shorter than four characters** in answers and in database rows: they are full of such numbers. In an address or a described field it is
  checked like any other, but the finding reads "let in: 200" instead of naming the table.
- **Your own record in another state:** one record of a kind means one state.

## Stand

- The requests are real, so a test database is needed (`…_dev`, `…_test`, `…_w<N>`) and a superuser login to it, as in the test environment and in CI.
- After every write the database is restored to what it was — along with whatever another test wrote during that same time. The file with the table
  needs its own turn: `--parallel=1`, as for integration tests.
- An endpoint with a request limit will answer 429, and the table will show `роль?429`.
