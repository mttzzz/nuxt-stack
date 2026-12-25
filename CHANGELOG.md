# Изменения

## 3.10.0

- **Words about a state can be read on a light page:** green, yellow and red of text, badges and alerts are shade 800 or 700 instead of 500, contrast from 1.8–3.3 to
  5.3 and more. The dark theme and the shades a project has set itself (`--ui-success`, `--ui-warning`, `--ui-error`) stay.
- **New guard `browserTooltips`:** `title` on an HTML tag, `UButton`, `UIcon` and the like shows the browser's own tooltip. Put `UTooltip` around the element, and
  `aria-label` on a button without words; until then write the number down as `known`.
- **New guard `lockedCommits`.** A commit replaced by hand in `bun.lock` leaves the archive and its checksum of the former one, and `bun install --frozen-lockfile`
  installs the old code without a word. Edit `package.json` only and run `bun install`; what is installed says `node_modules/@mttzzz/nuxt-stack/.bun-tag`.
- **Safari: a list scrolled deep and then shortened by a search opens at its first row again.** After the search was cleared it showed its middle: Safari moves
  a shortened list without telling the page. `useListScroll` is cured too, for a table of your own.
- **The code of notices is asked for again when the network is back.** Lost to a short break right after opening, it never came, and later losses were silent.
- **`nuxt-stack check:live --sign-in password`** for a portal without codes by mail: its sign-in form is asked at `/sign-in/email`.
- **`accessTable`, `self`:** the caller now stands in place of any person, not only of those in `people`: any record that is a row of the
  table holding all of the signed-in (`{ userId }` of a stranger in the body no longer fails with "no person in the request").
- **`accessTable`, exports:** an answer that is neither text nor JSON is no longer compared to find unknown query parameters, so
  snapshot lines of exports stop changing from run to run. Re-record the snapshot once if it had such a parameter; name a parameter you
  want probed in `bodies`.
- **The phone width at the end of an e2e test no longer makes things up.** With an anchored popup open, a keyboard the test drew or the sides
  of a turned phone emulated, the address is loaded anew on a phone instead of resizing the page (a test that answers requests itself is not
  measured there then). The phone width now runs the touch rules too: with a known-findings file, tests may fail on new findings such as a
  button seen only under a mouse.
- **Pictures of findings.** Each new cause with an element has a crop around it in `.tmp/inspect/pictures/`, path in the JSON (`picture`) and
  in the console.
- **One sign-in per role.** `signIn` in `test/pages.ts` is called once for each role, and the role's windows share the cookies and
  `localStorage` it left. A session kept only in `sessionStorage` or added by an init script is not carried over.
- **Big tables are measured fast.** Rows with `data-testid` no longer make the cost grow with their square (the covered-button check of a
  1000-row table went from 2.6 s to 24 ms), so tables stop falling out of the end-of-test time limit. The limit is 5 s now, and every page that did not fit it is listed.
- **Fewer false findings:** words under a notice are not "glued" to it; a pinned column does not "cover" what scrolls aside; a saturated
  warning block is not a foreign theme; a forwarding page names where a signed-in user lands; `inspect --only` with `axe-core` no longer
  stops on a long page of cards.
- **More cards found:** behind a data row under a group header, a button that opens the card without a menu, a drag handle drawn without a
  button.

## 3.9.0

Роботу: нельзя — `typecheck` меняет строку в `package.json`, новые гарды просят записать число нынешних мест.

### What to do in a project

1. `package.json`: `"typecheck": "nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue"` instead of `"bun --bun nuxt prepare && …"`. Until
   then the guard `checkScripts` is red and `nuxt-stack check` refuses in words.
2. Run the tests. A new guard that has found something names the number of places: write it down as `known` or fix them.
3. Replace `timeout` of `$fetch` with `signal`: ofetch drops the `timeout` as soon as the headers have arrived, and a body that hangs is never cut off.

   ```ts
   $fetch(url, { timeout: 5_000 }) // before
   $fetch(url, { signal: AbortSignal.timeout(5_000) }) // after; in the browser — timeoutSignal(5_000) from /errors
   ```

4. Migrations written by hand need a schema snapshot once, [the recipe](docs/defaults.md#подключить-не-исправляя-всё-сразу); or `migrations: { skip: 'reason' }`.

Everything below is optional.

### One command instead of your own scripts

- **`nuxt-stack check` runs all checks of the project at once** and shows every error, not the first one. It takes what `package.json` has of `fmt:check`,
  `lint`, `typecheck`, `lint:vue`, `test:unit`, `test:component`; `--full` goes on with `test:integration` and `test:e2e` on one stand when the fast ones
  are green. Add `"check": "nuxt-stack check"`, name your own checks in `"nuxt-stack": { "check": ["test:docs"] }`, delete home-made "run everything"
  scripts.
  - Code 0 only when everything was checked. The last line and `.tmp/check/result.json` name the commit, what is not committed, the code, seconds and number
    of tests of every step, and skipped tests by name. What this copy of the project does not have is named too, and the code is 3. The fields are a
    contract, see [docs/checks.md](docs/checks.md).
  - Ctrl+C stops everything it has started, exit code 130; only a stand build that has begun is finished, and the next run gets it ready.
  - `lefthook.yml` may keep one step instead of five to seven: `LANE_PLACE=<machine with the full checkout> sh scripts/hook-run.sh bun run check`.
  - A forgotten `.only` is an error under this command, in `bun test` and in Playwright.
- **`nuxt-stack prepare` is `nuxt prepare` only when `.nuxt` would change:** config, modules, dependencies, file names, auto-imported code,
  `definePageMeta`. An edit of a template, a component's body or a handler no longer waits for it. Fits `postinstall` too.
- **`nuxt-stack compare <site>` tells whether the build gives a visitor anything different from the live site:** status codes, headers, page text and browser
  files. Code 0 the same, 1 differs, 2 could not compare, 3 no build of the current sources; for a robot, `.tmp/compare/result.json`. What to build before it:
  [docs/release.md](docs/release.md).
- **`nuxt-stack check:live <site>` tells whether the site is alive after a rollout,** without signing in, letters or writes: readiness, the right build,
  compression and caching, 404 for an unknown chunk, closed endpoints, the sign-in form, the Sentry tunnel, security headers, search engines.
- **`nuxt-stack inspect` walks through the portal on the stand** in phone and desktop sizes, two themes and widths from 320 to 1920, clicks, types, submits
  forms and spoils the server's answers. It names what used to be found by eye: the server refused and the screen says "no data", `12.50` became 1250, a list
  does not fit. Describe the portal in `test/pages.ts` (`definePages` from `/test/inspect`) and add `axe-core` to `devDependencies`:
  [docs/inspect.md](docs/inspect.md). The first inventory is long: go page by page (`--only /orders`), record what is accepted with `--update`.
  Text of the colour of its background, «не найдено» beside words about a failure, a search forgotten by «Назад» are among the findings. A page nothing in
  the interface leads to needs its address in `params`.
- **`standTest` measures the page every passed e2e test stopped on:** text cut off or lying on other text, a button covered or beyond the edge, `undefined` on
  the screen. Findings are a line at the end of the run and `.tmp/inspect/e2e.json`; tests do not go red from them. To make a new finding fail a test,
  add `test/known-findings.json` with `{}` and run `playwright test --update-snapshots`.

### What nobody notices by itself

- **New: `/checks`, a nightly question to the database.** The project names the rows that must not exist: a name, words for a person, a drizzle query,
  exceptions with a reason. `runChecks({ db, checks })` from the schedule only reads and sends to Sentry only what is new: three old rows are silent, the
  fourth comes as its own issue. Add `checksSchema()` from `/checks/migrate` to the migrator, `server/checks.ts` and a tick of the schedule; start the list on
  a copy of the data with `nuxt-stack data-checks`. [docs/data-checks.md](docs/data-checks.md).
- **New: `/flows`, the pulse of exchanges with outside services.** The job passed and the work is not done: an empty answer, an error in the body of a 200, no
  token. The queue is green and Sentry is silent. Now the code names the outcome itself, `done(n)`, `refused('…')`, `skipped('…')`, and work without an
  outcome does not compile. The counters live in `nuxt_stack_flows.flows`, an alert rule reads them; the table comes from the migrator's step `flowsSchema`
  in `/flows/migrate`. [docs/flows.md](docs/flows.md).
- **New: `stack.requiredEnv`, what the server does not start without.** `requiredEnv: ['POSTGRES_URL', 'BETTER_AUTH_SECRET']`: a missing or empty variable ends
  the process before the application's code, the journal and Sentry name all of them at once, and the rollout stops. It also demands `NODE_ENV=production`.
  Dev, builds, lanes and the test stand are not affected. Replace your own plugin of this kind; keep checks of the format.
- **Server Sentry in a pod works without `NODE_ENV=production` too.** A variable forgotten in the image switched error reports off silently. Under Kubernetes it
  is on, except `NODE_ENV=test`, `NUXT_TEST_MODE=1` and a lane. A pod that must not report sets `SENTRY_DISABLED=1`.
- **New: `/test/bad-service`, a service that behaves badly.** `badServiceRules('warehouse client', { call, healthy, none, withinMs })` gives your client a real
  server that is silent, drips and tears its answer, is down, sends a page or nothing instead of data, asks to come later and renames fields. A client goes
  red when it does not answer in time, passes a failure off as "not found" or as a healthy answer, repeats a write blindly or comes before `Retry-After`.
  [docs/tests.md](docs/tests.md#плохая-служба--testbad-service).

### Pages before the code

- **New: `stack.openPages` — sign-in and pages opened by a link come as ready HTML.** A guest used to look at an empty page while the JavaScript was on its way.
  `stack: { openPages: { '/auth/signin': 'form', '/cards/**': 'document' } }`; `ssr: false` stays, other addresses answer as before.
  [docs/open-pages.md](docs/open-pages.md).
  - `'form'`: the form is seen at once and the app starts on top of it. What was typed before the start or filled in by a password manager stays. The running
    server draws the page, one for all guests; if it could not, the former empty page comes and the app draws the form. The code has not come in eight seconds —
    the form says so and offers to refresh the page.
  - The server itself sends a guest from a closed page to sign-in, without loading the app. It needs `stack.access` and `/auth/signin` in the list. An address
    with `?error=` is left to the app: that is a refusal of Better Auth that your code puts into words.
  - `'document'`: a page without a single script, and so is its error page. Mark your own scripts and styles with `data-stack-keep`, and delete your own clean-up
    of the HTML and the `noScripts` rule.
  - The check is `/test/open-pages`: `formPage(url)` and `documentPage(url, { text, scripts, status })`, one line of a test per address.

  - A page is drawn for `?redirect=`, for what counters append (`utm_*`, `gclid`, `yclid` and the like) and for the signed query of an OAuth connection, the last one for
    its own request and at most four at once. Any other parameter gets the empty page, as without `openPages`.
  - `nuxt-stack check:live` opens every `'form'` address and fails when the form is not in its HTML.

  Before you turn it on:
  - `app.vue`, the layout, the middleware and the plugins without `.client` run on the server too for these pages, where there is no `window`, `document` or
    `localStorage`;
  - give the sign-in page a `<title>`, and the app `app.head.htmlAttrs.lang`;
  - what `app.vue`, the middleware and the plugins subscribe to on the server is never released there: no `onUnmounted`, no `onScopeDispose`. Subscribe in `onMounted` or
    under `import.meta.client`; `useSession()` of Better Auth is safe;
  - raise a notice of a global middleware in `onNuxtReady`, or it is a hydration mismatch;
  - mark a page that your middleware opens by a condition (`signInRedirect(to, { required })`) with `definePageMeta({ access: 'public' })`, or a guest will not
    get there: your middleware no longer runs for a guest on a closed page;
  - a test that waits for the app to take a guest away from a closed page will see a 302;
  - a visible e-mail field no longer means that the app has started: wait for the button «Получить код» to become enabled, or for what your test is about;
  - a test of the address after a retried load proves something only once the app has started: before that the address is clean for a moment by itself;
  - a test that breaks a chunk of the sign-in page: the page now names more files in `modulepreload` than the app imports at the start, so check that the chunk you
    break really is needed, or the test is green for no reason;
  - a test that forbids `console.error` and blocks chunks: let through `Hydration completed but contains mismatches.` and `[NUXT_E1005]`.

- Pages with the `noScripts` rule carry no scripts of the package: the loading guard reported to Sentry from there about an app that is not meant to start.

### Guards and types

- **Ten new guards in `stackGuards`** for mistakes that used to reach people:
  - `controlNames`: an icon button, a field, a window or a picture link without a name, a caption hidden on a phone together with the name;
  - `keyboardClicks`: a click that the keyboard cannot make;
  - `formWords`: a form where the browser refuses before the schema, in its own language;
  - `rejectedFiles`: a wrong file that disappears silently;
  - `errorPage`: an error page with Nuxt's English text, or none of your own;
  - `pageWeight`: a chart, a calendar, a table or an editor of a closed window that the page waits for;
  - `apiRoutes`: a call to an endpoint that does not exist, or with a wrong method;
  - `idleRoutes`: an endpoint that nobody calls (before you delete one, [look for its callers](docs/defaults.md) among the neighbours too). Its page is gone, and it still answers everyone who is signed in, by the rules of the day it was written.
    Delete it; what is called from outside (a webhook, a neighbour service) goes to `except`, a whole directory at once: `'server/api/webhooks/'`;
  - `fetchDeadline`: a request from the server without a deadline, and `timeout` of `$fetch`;
  - `migrations`: a drizzle schema changed without a migration.

  Nothing has to be fixed on the day of the update: `stackGuards({ controlNames: { known: 40 } })` holds today's number, and it can only go down. A lawful
  place goes to `except` with a reason. [Details](docs/defaults.md#подключить-не-исправляя-всё-сразу).

- **A deleted or misspelt component in a template is a type error.** `<UButon>` used to draw an empty place. The same for directives. Declare a component that a
  plugin registers in `GlobalComponents`.

### Rights

- **New: `accessTable` in `/test/access`, the table of rights.** Every role calls every endpoint of the build with its own record and with a foreign one, in the
  address, in the fields of the body and in the query, and the database tells what the request has done; after every write it is put back. It finds a foreign
  record that was read, changed or deleted, the address of a foreign file in a body, a personal field or a secret in an answer and a button whose endpoint
  refuses. The rest is a table, a line per endpoint: keep it as a snapshot, and a change of rights shows in the diff. [docs/access.md](docs/access.md).
  - The project writes one test: a person signed in under each role, an own and a foreign record of each kind, the address of an own and a foreign file. Bodies
    are found by themselves; what was not found or not described is listed. `params` names the records of the path for one endpoint that needs another state.
  - What is meant to be open goes to `allowed`, and a permit says to whom and to what: `{ 'GET /api/cards/:id': { roles: ['master'], reason: '…' } }` —
    `labels` for others than `foreign`, a field after a space in the key. A permit, or a role or label in it, that covers nothing is reported.
  - With findings the table is written to `.tmp/access-table.txt`, and the error names it. The table and the findings are in English.
  - The file with the table runs alone (`--parallel=1`): it would also undo what another test writes beside it. Only the database is put back: an object a
    `DELETE` erased from the storage stays erased.
  - Hand-written "this role gets 403 from this endpoint" tests are redundant wherever the table gives a clear verdict. Keep them for `role?…` cells and for
    endpoints it lists as not checked or without a valid request.
  - `personal`: `{ email: { roles: ['admin'], also: { 'crm.users.email': 'users.crm_user_id' } } }` — where else a person's value of a field lives.
  - `secrets: ['users.password_hash', 'sip_accounts.password']`: the values of these columns are looked for in every answer of every role, whatever the answer
    calls them, `jsonb` insides included, and are never sent in a request. A finding names the column, never the value. A column that proves nothing is an
    error or is listed above the table. A whole row leaves through a relation without `columns`, `...getColumns(table)` and a bare `.returning()`: name the
    columns everywhere.
  - Library selects are asked with `selectedIds` of a foreign record too. `buttons` takes one field of an endpoint, `{ route, body }`, and leaves out a record that already
    holds the value; `self` lists what nobody may do to oneself; `links` names the fields with a plain link, which are not stored files. A field ending in `Key` is a stored file only after a word that
    says so (`fileKey`, `storageKey`): `apiKey` is not one.
- **`portal()`: answers over HTTP carry no session token.** The cookie is `HttpOnly` so that a script of the page cannot read that value, and `/get-session`, the
  sign-in and impersonation handed it out. `auth.api.*` keeps it; the client's types still promise the field, in the tab it is `undefined`.
- **`definePeoplePolicy`: from inside an «enter as» visit both cards are view-only,** of the person visited and of the visitor. The name, the e-mail and the photo
  of the person visited could be changed through the admin card. `peopleRules` checks it: a portal that goes red has a handler that does not ask the rule, or
  asks it without `session.impersonatedBy`.

### Files, lists, chunks

- **New: the list table — `useList` and `/tables/data-table`.** The page's list is one object (rows, the selection in the address, filters) and the table
  takes it whole, so a failure cannot be forgotten. A refusal on the merits (403, 404) stands instead of the rows with its reason, not «Ничего не найдено».
  When the server or the network is down, the table says nothing and keeps looking unanswered: the strip under the page header speaks, retries by itself
  and re-reads the table. Also in it: empty and empty-because-of-filters in different words, loading on scroll with «Показано 200 из 12 363», row selection
  that survives loading, search and sorting, «Новых: 3», «Back» to the same row, column widths that do not jump, and phones. Your own wrapper over `UTable`
  (scroll loading, «Наверх», the new-rows pill, footer, empty state, failure panel, column widths) is not needed: remove it. How to move:
  - `useFilters` + `useListAddress` + `useInfiniteRows` + `onMounted(rows.refresh)` → `useList({ route, router, url, defaultSort, filters, cacheKey })`; what
    the page limits the list to (`limit`, `partnerId`) goes to `scope`;
  - `<DataTable :list="list" :columns="columns" :to="({ id }) => `/orders/${id}`" caption="Заказы" empty="Заказов пока нет">`; cells are `UTable` slots:
    `#client-cell="{ row }"`;
    — a column's width is `meta: { width: '150px' }` or `meta: { weight: 2, minWidth: '180px' }` (type `ColumnWidth`), and `from: 'sm'` leaves the column
    out of a narrower table; keep your presets as plain objects of yours;
    — a tab chosen from the start — `useList({ tabKey, tabInitial })`, and a `watch` that filled it in goes away; your words for an empty search — the slot
    `#nothing-found="{ reset }"`; your words for a refusal — `failureText`; «Back» that undoes the last search, sort or filter — `history: 'push'`;
    — filters remembered under the path of the page — `memoryKey: route.path`, or everybody loses the saved ones;
    — the spinner of a search field beside the table — `list.isLoading`;
    — your own code that took deleted rows out of the selection is not needed: a row that leaves the list leaves `v-model:selected`;
  - remove `@click.stop` on links and buttons inside rows, `rowEstimateSize`, `get-row-id` and your own `useListScroll`;
  - a table in a modal or a panel, on a page without `UDashboardNavbar`, or in a project without `createQueryClient`: `useList({ ownFailure: true })`, and
    it names every failure itself.

  A list with page numbers moves together with its handler: it needs the `/lists` protocol (`defineListHandler`). [docs/tables.md](docs/tables.md#the-list-table).

- **`useInfiniteRows`: a quiet refresh reads everything loaded, not only the first page.** A row further down no longer stays changed or deleted on the
  screen, and a row that leaves the top no longer announces «Новых: 1». One page deep the request is as before; deeper, a request takes up to 200 rows with
  `limit`. An endpoint of yours that answers 400 or 422 to that is read by its ordinary pages. Past 1 000 rows the rest is read again by scrolling.
- **The default sort is no longer written to the address.** `/orders` stays `/orders`. A test that expected `?sortBy=…&sortOrder=…` after opening a list
  drops that expectation.
- **A search field with `v-model.lazy` loses typed characters** when it rerenders on an answer. Hold the text in a `ref` and send it on `@change`:
  [docs/tables.md](docs/tables.md#the-list-table).
- **The package's components are written in ordinary Tailwind and Nuxt UI classes, with `ui.experimental.componentDetection` too.** The module shows the
  project's Tailwind its components and tells Nuxt UI what they are built from: listing `'Alert'`, `'Button'`, `'Calendar'` and the rest in
  `componentDetection` for the sake of the filter bar, the failure strip and sign-in is no longer needed — remove it. Styles grow by 0.1 KB (brotli), with
  `componentDetection` by up to 3 KB.
- **People's files: `/uploads`.** A file goes from the browser straight to the storage, and the write takes the key of a ticket, not an address: nobody can name
  a file of someone else, an abandoned one is removed by itself, a repeated write does not add a second file. On the server a write is one call of
  `uploads.write`; in the browser `uploadFiles` uploads, shows the percentage and does not resend what has arrived; when the storage cannot be reached, the
  file goes through the server as a stream. `uploads.audit` names records without a file and files without a record. [docs/uploads.md](docs/uploads.md). To move:
  - add the migrator's step `uploadsSchema()`; it installs the operation keys itself;
  - an endpoint that takes the **address** of a file from the browser goes to `uploads.issue` and `uploads.write`: files are later deleted by that address,
    and one person could delete another's file;
  - put `uploads.collect` into the schedule, once an hour, and `uploads.release` into the transaction that deletes a record;
  - remove your XHR with progress, `useOperation` of such writes and `isSaving` for uploads. Your own table of tickets goes one release later, when it is empty.
  - `formerFolders: (target) => [...]` of a purpose names the folders where files of a target lay before: `release` accepts them too, nothing is written there. A
    file outside `folder` and `formerFolders` stays in the storage and is named in the log, so name your older layout before the first deletion.
  - An empty file is refused; `IMAGE_FORMATS` refuses SVG, HEIC and BMP (add `'HEIC'` for photos of an iPhone and re-encode them in `prepare`).
  - A deleted file is erased by the next `collect`, so it stays reachable by its address for up to an hour longer.
- **While `uploadFiles` is running, «Обновить» and the move to a new version wait,** as they wait for a write through `$fetch`.
- **A request that is too large gets words.** The server refused a body over 128 MB with an empty 413; now it is «Слишком большой запрос: сервер принимает до 128 МБ»
  with the code `BODY_TOO_LARGE`. An endpoint that reads the body as a stream gets its own limit from `stack.server.bodyLimitsMb: { '/api/uploads': 500 }`.
- **Filters: Enter takes the found row even when the mouse lies on the list.** The list shrank from under the pointer, the highlight was gone, and Enter did nothing.
- **Errors of a foreign script on the page do not come to Sentry from its timers either.** The SDK wrapped `setTimeout` and the like, a frame of our bundle got
  into the stack, and the script passed for ours. The wrapping is off; what your own code throws there still arrives, as an error of the window.
- **The strip speaks about a table as soon as about any other read:** three seconds after a refusal, ten seconds of silence. `useInfiniteRows` used to tell it only when
  its own retries were over, 8–16 seconds later. A read of your own given to `watchDirectRead` may do the same with `asking`, see [docs/errors.md](docs/errors.md).
- **The code of a notice comes within three seconds even to a busy tab.** Nuxt UI loads it when the tab is idle, and until then a click without a network looks
  dead: neither «Страница не открылась» nor the page's own words. The first screen does not get heavier. If the network was lost even earlier, the next click brings the words.
- **Notices do not take clicks beside themselves.** A strip of 16 px above them did. Remove your own `pointer-events-none` of `toaster.slots.viewport`.
- **A new version of the package does not rename browser files by itself.** With `linker = "isolated"` the number of scoped styles was counted from a path that
  holds the package version, and every update made everyone download the sign-in page and the entry file again. The first build on this version still renames.

## 3.8.0

Not released on its own: everything here came out with 3.9.0. Moving from 3.7, do both lists.

Роботу: нельзя — нужны `stack.search`, прелоад тестов и строка в `lefthook.yml`.

- **Полоска о сбое чтения не ждёт, пока кончатся повторы.** Сервер лежал при открытии страницы — человек 10–12 секунд смотрел на пустой каркас. Теперь
  она встаёт через три секунды после начала чтения, если отказ уже был, и через десять, если сервер молчит: «Сервер отвечает дольше обычного».
  Обновление показанных данных получает отказы — «Данные не обновляются с 12:40» тоже через несколько секунд, а не через двенадцать. После отказа
  замолчал и новый запрос — полоска прервёт его сама; раньше данные не возвращались, пока не обновят вкладку.
- **Таблица не остаётся старой молча.** Тихое обновление `useInfiniteRows` по событию упало — строки оставались прежними до следующего события, даже
  после переподключения сокета. Теперь полоска говорит «Данные не обновляются с 12:40» и перечитывает сама.
- **О сбое загрузки таблицы и её следующей страницы тоже говорит полоска,** если сама таблица его не назвала через `failureText`. Панель под
  таблицей оставьте для отказа по делу: `v-if="list.failure.value && !isOutage(list.failure.value)"`. Снимать её можно только с этой версии:
  раньше полоска о таких сбоях не знала.
- **Новое: `watchDirectRead` из `/query`** — отдать полоске чтение своего хранилища, мимо vue-query и `/tables`. Без него уберёте свою панель, и о
  сбое не скажет никто. [docs/errors.md](docs/errors.md#полоска-о-сбое-чтения).
- **Одно действие — одно уведомление.** На 503 приходили два: общее от `unavailable` и своё от `onWriteFailure`, и слова спорили, а пачка записей
  давала их по одному на каждую. Теперь `unavailable` ждёт 0,3 секунды и молчит, если проект назвал отказ через `failureText`. Глушите свои
  ошибки, пока видно общее уведомление, — уберите: оно теперь приходит последним.
- **Новое: `isOutage(error)` из `/errors`** — виноваты сервер или связь, а не сама просьба. О таком сбое чтения говорит полоска, и своя панель
  ошибки нужна только для отказа по делу: `v-if="error && !isOutage(error)"`. Без этого панель сменяет полоску, когда кончаются повторы.
  Убрали панель — проверьте заготовку: `v-else-if="!data"`, а не `isPending`. Иначе после отказа страница скажет под полоской «Заказов нет».
- **Вкладка открывается, если соединение умерло, а сервер жив.** `waitForSession` ждала пропавший ответ две минуты и показывала экран 503. Теперь
  через 30 секунд молчания она спрашивает заново.
- **Страница раньше узнаёт, кто вошёл.** Запрос `/api/auth/get-session` уходит вместе с HTML, а не после загрузки кода, и его ответ достаётся
  первому чтению клиента Better Auth. При 120 мс до сервера сессия и данные за ней приходят раньше: при первом открытии на 120–150 мс, при
  повторном на 60–80 мс. Работает у всех, у кого включён `stack.access`; в проекте менять нечего, на сервер по-прежнему приходит один запрос.
  На страницах с `access: 'public'`, кроме страницы входа, раннего запроса нет. Свой такой запрос, если завели, уберите. Ручки Better Auth не на
  `/api/auth` или клиент шлёт свои заголовки — выключите: `access: { earlySession: false }`. Тест, который роняет `get-session` при открытии
  страницы и считает запросы, увидит на один больше: первый отказ достаётся раннему запросу, и приложение сразу спрашивает само.
- **Страница открывается раньше: SDK Sentry грузится после первого экрана.** Он ехал в первом файле каждой страницы и занимал в нём 31 КБ сжатого кода
  и 113 КБ разбора. Теперь это отдельный файл: его берут, когда вкладка освободится, но не позже двух секунд после старта, а при первой ошибке —
  сразу. На телефоне с медленной сетью кнопка появляется примерно на 0,2 секунды раньше. Случившееся до SDK не теряется: ошибки, строки консоли и
  вызовы `/logger/client` уходят со своим временем, стеком и метками, а если страницу закрыли раньше или файл SDK не дошёл — уходят без него. Что
  изменится и что сделать у себя:
  - without the SDK each different error leaves once per page: copies thrown from the same place are not sent. Up to 30 wait for the SDK. A page that is being closed sends 64 KB of them, the browser allows
    no more in the background;
  - `@sentry/vue` в коде страниц не импортируйте: SDK вернётся в первый файл. Из `vite.optimizeDeps.include` его уберите: в dev он больше не грузится;
  - в крошках события нет кликов, запросов и переходов первых секунд: их записывает сам SDK;
  - у события, ушедшего без SDK, нет аргументов логгера и крошек; узнать его можно по `sdk.name: nuxt-stack.early-beacon`;
  - ошибка из обработчика, поставленного через `addEventListener`, приходит как непойманная ошибка окна, без имени обработчика;
  - тест, который ждёт событие в `/api/sentry-tunnel`, ждёт его до пары секунд дольше: сначала грузится SDK.
- **События Sentry из браузера не пропадают, когда их много подряд.** SDK не читает ответ туннеля, а Chromium считает такой запрос незаконченным и после
  64 КБ отправленного — это около десятка событий — отклонял следующие, пока память страницы не почистится. Теперь ответ дочитывается. В проекте
  менять нечего.
- **Новое: `portal()` из `/better-auth` — снаружи отвечает только названное.** Вкладка зовёт у Better Auth четыре–шесть ручек, а отвечает он с
  плагинами на полсотни, и новая версия приносит ещё. С плагином `portal({ open: [...] })` открыты вход и то, что назвал портал, остальное — 404 без
  тела; `auth.api.*` на сервере работает как прежде. Предел писем, отказ незнакомому адресу и адрес клиента за шлюзом уже внутри: `disabledPaths`,
  `clientAddressOptions`, `createCodeQuota` и `refuseUnknownEmail` из конфига уберите. Чтение сессии больше не упирается в общий предел Better Auth:
  сто запросов подряд с одного адреса — это весь офис, и сосед видел бы белый экран. Перед переходом:
  - незнакомому адресу `portal()` отказывает словами. Где до сих пор отвечали успехом (список адресов — тайна, регистрация открыта), —
    `unknownEmail: 'allow'`;
  - к порталу подключаются приложения по OAuth — назовите и их адреса: `/jwks` нужен самому порталу, если у `requireMcpAuth` задан `jwksUrl`, а вместо
    `/error` можно задать `onAPIError.errorURL`;
  - список держит тест: `openPaths(auth)` отвечает, что открыто, а запись с опечаткой и подключение, которому чего-то не хватит, — ошибка. О
    закрытой ручке, которую зовёт ваша же страница, скажет Sentry; чужие запросы — строка в журнале.

  Прежний путь, `disabledPaths` с `CLOSED_AUTH_PATHS`, работает как раньше. [docs/sign-in.md](docs/sign-in.md#что-отвечает-снаружи--portal).

- **Новое: `/people` — кто из людей кого может менять, одно правило на сервер и кнопки.** `definePeoplePolicy({ outranks, owner })`: лестница ролей
  (`byRank`) или права из базы (`byPermissions`). Старшего и закреплённого владельца не трогает никто, себя не блокируют, не понижают и не удаляют — и
  из входа «как» тоже, прав сверх своих не выдать. Почту владельца не меняет и он сам: по ней портал его узнаёт. `assert` в ручке отвечает 403 со
  словами, `can` — кнопке, `refusal` — те же слова экрану, `isOwner` — владелец ли это. Смена почты — отдельное действие: код входа уйдёт на новый
  адрес, а телефон, должность и прочие поля карточки — это `rename`, его проверяйте при любой правке. Форма, которая шлёт карточку целиком,
  сохраняется: прежние роль и почта — не правка. Вход «как» бывает строже правки — `mayImpersonate`. Свои такие проверки замените.
  [docs/people.md](docs/people.md).
- **Новое: `/test/people` — те же правила на живом сервере портала.** `peopleRules({...})` под `bun test`: проект даёт роли, людей и свои запросы, а
  правила проверяют отказы, что база осталась прежней и что блокировка, понижение и удаление кончают входы, открытые человеком под чужим именем.
  Покраснело «из него под третьим не войти» — ручка Better Auth пускает под чужим именем ещё раз и теряет, кто вошёл: поставьте правило в
  `hooks.before`, как в [docs/people.md](docs/people.md#вход-как). `act.edit` (поле без своего действия, например телефон) и `saveCard` (имя и роль
  одним запросом) передайте обязательно, если такие запросы у портала есть: без них дыры в ручке правки остаются зелёными.
- **`defineListHandler`: `scope` и `fetch` получают и `session`.** Список людей с ответами «что с ним можно» строится без `runList`:
  `peoplePolicy.can(ctx, row, 'ban')`.
- **Новое: `stack.search` — виден ли сайт поисковикам.** `false` ставит `X-Robots-Tag: noindex` на каждый ответ и отдаёт свой `robots.txt`, список путей
  открывает только эти страницы, `true` ничего не меняет. `Disallow: /` поиск не закрывает: адрес страницы по чужой ссылке попадает в выдачу и с ним.
  Ответьте в `nuxt.config.ts`, этого требует новый гард `search`; с закрытым поиском удалите `public/robots.txt` и метатеги `robots`.
  [docs/defaults.md](docs/defaults.md#поисковики--stacksearch).
- **`UTable`: слова пустой таблицы стоят по центру экрана, а не таблицы.** На телефоне широкая таблица уводила «Ничего не найдено» и «Повторить» за
  край. Содержимое `#empty` и `#loading` должно быть блоком (`<div>`, `UEmpty`): голый текст темой не сдвинуть. Свои классы ради этого уберите.
- **`useSelectSearch`: щелчок по видимой строке выбирает её сразу,** даже пока едет ответ на набранное. В 3.7.1 до ответа отменялся и он, а нужен
  был только Enter: тот берёт подсвеченную строку вслепую.
- **`useSelectSearch`: ожидание и сбой называет сам список.** В окне формы полоску закрывает затемнение, а в списке стояло «Нет данных». Теперь в
  `items` вместо вариантов — «Загрузка…», «Не удалось загрузить список» и «Повторить», а без права — «Нет доступа к списку». Проверьте у себя:
  - ищете среди вариантов или берёте первый — берите `options`: в `items` бывают эти строки;
  - собираете из `items` свои — сохраняйте строку целиком: `{ ...item, disabled }`;
  - the `#item` slot also gets the «Повторить» row: tell it by its `icon`.

  No right to the list — the labels the page gave itself through `setSelected` stay.

- **`useSelectSearch`: выбранное не теряется, пока едут названия.** Оно стоит сразу, с подписью «Загрузка…». С `multiple` выбор, сделанный до
  прихода названий, стирал прежний, а после удачного повтора в поле оставалось «Не загружено». Не прочиталось название — говорит полоска, и её
  «Повторить» спрашивает его снова.
- **Фильтры: чип подписывается, как только ожил сервер.** Раньше сбой его подписи молчал, а перечитывался, только когда моргнёт сеть.
  Непрочитанное в редакторе названо «Не загружено», а не «Нет в списке».
- **Фильтры: набрали название и сразу Enter — чужое больше не выбирается.** До ответа на набранное Enter брал первую строку прежнего списка, как в
  селектах до 3.7.1.
- **Серверный Sentry — только в поде Kubernetes и не в дорожке с тестами.** Прод-сборка, запущенная ради проверки, слала свои падения в прод-проект. Теперь там он
  выключен и пишет об этом строку в журнал. Сервер живёт не в кластере — задайте `SENTRY_DISABLED=0`.
- **Гард выкатки знает ключ `podSecurity`:** ему нужен чарт не ниже 1.15.0.
- **Гард `checkScripts`: шаг `fmt:check` в `lefthook.yml` закреплён за машиной с полным чекаутом:** `LANE_PLACE=<машина>` в начале или в `env`,
  или `--on <машина>`. В копию на другой машине
  `AGENTS.md` и `docs/` не ездят, и проверка там зелёная при любом их формате.
- **Тестовый стенд прогон поднимает сам.** `stack.assertReady()` больше не отказывает, когда сервера нет, а собирает проект, накатывает миграции
  и ждёт готовности. Живёт стенд, пока идёт хоть один прогон, и ещё 12 секунд; начатую сборку доделает и без прогона, следующему она достанется
  готовой. Изменились исходники — следующий прогон соберёт заново, изменились миграции — перезапустит стенд с накатом. Упало — в ошибке код и
  конец журнала `.tmp/test-stack/server.log`, один раз на прогон. Подробно — [docs/tests.md](docs/tests.md#стенд). Что сделать у себя:
  - `await stack.assertReady()` — на верхний уровень прелоада, из `beforeAll` уберите: у хука свой срок, и сборка в него не помещается;
  - поставьте его раньше всего, что трогает базу, и в прелоаде, и в `globalSetup`: на новой дорожке базу создаёт стенд;
  - «поднимите стенд заранее» в комментариях, скриптах и инструкциях устарело. `test:server` нужен, только чтобы стенд стоял и между прогонами.
    Такой стенд прогоны не гасят, а после правки исходников или миграций отказываются на нём идти: остановите его, и прогон поднимет новый сам;
  - из скриптов, где тесты идут один за другим, `test:down` уберите: он погасит стенд и соседнему прогону;
  - миграции не в `drizzle/` назовите в `buildInputs`: иначе стенд, который ещё стоит, новой не заметит;
  - прогон, который чистит таблицы, рядом с другим не запускайте: база у них одна.
- **Тесты идут на том коде, который лежит на диске.** Исходник сломали и вернули, пока шла сборка, — сломанный попадал в стенд, а тот считался
  собранным из исправного. Теперь стенд собирает заново, до трёх раз. Сборка, которая сама переписывает файлы в `app`, `server` и других своих
  входах, стенд больше не поднимет: пусть пишет в `.nuxt`.
- **Служба дорожки спит — прогон называет её в первые секунды.** Postgres и Redis он спрашивает до сборки, соседей из `readiness` — пока она идёт.
  Без Redis сервер считает себя готовым, и раньше об этом узнавали по тестам, упавшим от срока.
- **Браузерные тесты без готового стенда падают сразу, а не по минуте на каждом.** `standTest(base, { stack })` проверяет стенд до первого теста и
  без `globalSetup`. Сосед по дорожке так и не поднялся — у каждого воркера упадёт по тесту с его именем, и прогон остановится с кодом 130.
- `killBrowsers` гасит только браузеры, оставшиеся без своего прогона. Раньше конец одного e2e закрывал браузер соседнему.
- Порт стенда занят чужим процессом — ошибка называет его номер и команду ещё до сборки, а не советует `test:down`.
- Стенд пересобирается и после правки `test/stack.ts`: `env` из него запекается в сборку, а раньше правка проходила незамеченной. `test:down` гасит
  и начатую сборку.
- `BUN_RUNTIME_TRANSPILER_CACHE_PATH` из окружения доходит до стенда. Образ `oven/bun` и дорожка выключают этим ключом кэш транспилятора, а сервер
  стенда ключа не видел и на каждом старте писал на диск мегабайты.
- **Меню больше не мешает первому экрану.** Nuxt берёт код страниц по всем видимым ссылкам, едва меню показалось, и он ехал вперемешку с данными
  самой страницы. Теперь это начинается через три секунды после первого экрана, а щелчок ничего не ждёт. В проекте менять нечего; тест, который
  ждёт предзагрузку показавшейся ссылки, увидит её на три секунды позже.
- **Щелчок без связи больше не роняет вкладку.** Код страницы не доехал — вкладка открывала её целиком, не спросив, отвечает ли сервер, и без сети
  от портала оставался белый экран. Теперь вкладка и всё набранное остаются на месте, а на Nuxt UI всплывает «Страница не открылась» с кнопкой
  «Повторить». Без Nuxt UI скажите сами: событие окна `app:page-unreachable`.
- **Не доехала предзагрузка — вкладка больше не перезагружается.** После выкатки прежнего кода на сервере уже нет, и вкладка обновлялась на месте
  вместе со всем набранным. Теперь страницу новой сборки открывает щелчок. Тест, который ждал такой перезагрузки, переведите на щелчок.
- **Safari: страница, которую обновили на полпути, не остаётся под «Загружаем страницу…».** Сбой загрузок прошлой страницы приходил в окно новой, и
  та принимала его за свой.
- **Вход: страница открывается сразу после последней цифры кода.** Форма берёт её код, пока человек ищет письмо.
- **После выкатки вкладка докачивает только изменившееся.** Имена экспорта в чанках браузера полные: правка трёх страниц приложения переименовала
  4 файла из 134, а раньше 107. Цена — первое открытие тяжелее на 0,5–3 %, страница входа — на 1–4 КБ brotli: покраснел бюджет веса — поднимите его
  на эту долю. К вам приходят в основном по одному разу — верните короткие имена, [docs/defaults.md](docs/defaults.md).
- **Чанки с CDN легче примерно на 15 %.** `publish-assets` и `publish()` кладут в бакет копию `.br` из сборки под именем самого файла, с
  `Content-Encoding: br`, а не оставляют CDN сжимать его на лету. С `compressPublicAssets: false` копий нет, и файлы едут как раньше: у проекта с CDN эту
  строку уберите. Свой скрипт, который берёт чанк из бакета, должен понимать `br` (`curl` — с `--compressed`). `storage.put` и `storage.touch`
  принимают `contentEncoding`, `storage.head` его возвращает. **С такого бакета не откатывайтесь прежним образом:** 3.7 продлевает жизнь чанка, теряя
  его `Content-Encoding`, и через две недели стили и код перестают читаться. Откат — новой выкаткой прежнего кода: она зальёт чанки заново.
- **HTML каждой страницы легче на 6 КБ, в brotli — на 0,8 КБ:** скрипты, которые пакет вставляет в разметку, минифицируются при сборке.
- **Новое: `firstScreenTest` из `/test/e2e` — сколько весит первый экран и сколько раз подряд он ждёт ответа.** Считает браузер, поэтому видно то,
  чего не видел `criticalPathBudget`: код, который страница просит сама, значки, шрифты, лишний запрос перед страницей и файлы, отданные без
  сжатия. Красный, если вес кода, стилей или шрифтов ушёл от принятого больше чем на 4 КБ — в любую сторону — или стало другим число ожиданий.
  Что сделать: завести `test/e2e/first-screen.spec.ts` со страницей входа и одной-двумя за ним, принять числа командой из упавшего теста и
  закоммитить `test/first-screen.json`. Прежний бюджет работает как раньше и уйдёт в следующем мажоре.
  [docs/tests.md](docs/tests.md#первый-экран--firstscreentest).
- **Новое: `measureFirstScreen(page, адрес, селектор)` — тот же замер отдельно, в том числе на живом адресе.** `bun scripts/first-screen.ts
  <адрес> <селектор>` из чекаута пакета покажет, сколько лишнего пришло против brotli 11: потерю сжатия на шлюзе или CDN стенд не видит.

## 3.7.1

- **`useSelectSearch`: набрали название и сразу нажали Enter — чужая запись больше не выбирается.** Пока ехал ответ на набранное, в списке стояла
  прежняя выдача с подсветкой на первой строке, и Enter брал её: искали одного, в форме оказывался другой. Теперь до ответа ни Enter, ни щелчок
  ничего не выбирают, список остаётся открытым, а с ответом подсвечена его первая строка. Вид списка прежний, в проекте менять нечего. Собираете из
  `items` свои варианты — сохраняйте `onSelect`: `{ ...item, disabled }`.

## 3.7.0

- **Сбой сервера больше не выглядит как «ничего не найдено».** Чтение через `createQueryClient` или `useSelectSearch` упало, а страница об этом
  молчит — под `UDashboardNavbar` встаёт полоска «Не удалось загрузить данные» с кнопкой «Повторить». Другие чтения удались — «Часть данных не
  загрузилась», данные есть, но не обновляются — «Данные не обновляются с 12:40». Ставит её сам модуль. О сбое, который страница показала через
  `failureText`, полоска молчит; своими словами мимо него — `meta: { ownFailure: true }` у запроса и `ownFailure: true` у селекта, иначе скажут
  дважды. Неважное чтение, которое есть на каждой странице (меню, счётчик), пометьте так же. Каркасу без `UDashboardNavbar` полоска нужна своя, это
  держит новый гард `readNotice`. [docs/errors.md](docs/errors.md#полоска-о-сбое-чтения).
- **`watchSession`: `unavailable` приходит только о действиях человека,** не о чтениях. О них говорит полоска, а она перечитывает сама, и
  уведомление «Сервис недоступен» всплывало бы на каждой её попытке. Тест, который ждал его на `GET`, переведите на запись.
- **Свои классы в `app.config.ts` больше не отменяют заводские молча.** Проект задал списку цвет в `select.slots.content` — и терял ширину, которую
  поставил пакет. Теперь заводские классы лежат в темах самого Nuxt UI, и он складывает их со своими, а в споре главнее свой. Заводское,
  повторённое у себя, уберите. Убирали заводское тем, что не повторяли его, — напишите обратный класс: свой `dashboardGroup.base` без нижнего
  отступа теперь требует `pb-0`.
- **`USelectMenu` и `UInputMenu` с `virtualize`: длинные названия больше не налезают на следующую строку.** Перенос, заводской с 3.6.0, там
  выключен: высоту строк такой список назначает, а не меряет. Свою правку ради этого уберите.
- **`createRedisClient`: команда не висит, когда Redis замолчал совсем.** Молчат и новые соединения — ioredis откладывал команду для повтора и не
  отвечал никогда. Теперь через 8 секунд она отвечает отказом. Командам, которые ждут дольше (`BLPOP`), вместе с `socketTimeout` задайте
  `commandTimeout`.
- **`useSelectSearch` не спрашивает подписи для закрытого окна.** Значение сменилось, пока `openRef` ложен, — запроса нет, подпись прочтёт
  открытие. Селекту, который стоит на экране и с закрытым списком, нужен `immediate`.
- **`/sessions`: под входом «как» чужие устройства только видны.** `revoke` и `revokeOthers` отвечают 403, свою такую проверку уберите. Для
  ручек имени и фото — `assertOwnVisit(event.context.session)`. Кнопки под чужим входом погасите сами.
- **`CLOSED_AUTH_PATHS` закрывает и ручки плагина `admin`,** кроме входа «как» и выхода из него: ими администратор блокирует, повышает и
  удаляет людей мимо ваших правил. Закрыта и `/revoke-sessions`: из входа «как» она гасила человеку все устройства. То же делает
  `/revoke-other-sessions`, поэтому добавьте `REVOKE_OTHER_SESSIONS_PATH`, если ещё не добавили. `auth.api.*` на сервере работает как прежде.
  Зовёте такую ручку из браузера — замените своей.
- **Новый гард `authLog`:** `logger.level` у `betterAuth`. С ним каждый отказ входа печатается ещё и ошибкой, и опечатка в адресе приходит в
  Sentry. Строку уберите: умолчание — тот же `warn`.

## 3.6.0

- **Выкатка больше не заставляет вкладку качать код, в котором ничего не изменилось.** Номер выпуска стоял внутри входного файла и общего чанка
  и на каждой выкатке менял имена почти всех файлов. Теперь он только в разметке страницы. Встроенные скрипты защиты и раннего отчёта тоже
  вставляет сервер: раньше они лежали ещё и во входном файле. Ищете их в разметке — атрибут теперь `data-nuxt-stack`, а не `data-hid`.
- **Кнопка «Обновить» больше не обрывает сохранение.** Записи через `$fetch` и `fetch` пакет считает сам: пока хоть одна в пути, `reload()` из
  `notify` отвечает `false`, и страница обновится сама, когда та кончится. Не удалась — страница остаётся, а `notify` зовётся снова. Править у
  себя ничего не нужно. Загрузку через `XMLHttpRequest` и паузу между шагами операции назовите в новом `isSaving`; проверку записей в
  `canReload` уберите. Подробно — [docs/version.md](docs/version.md).
- **Вход: незнакомому адресу говорят правду.** С `disableSignUp` Better Auth такому письма не шлёт, а отвечает успехом, и форма обещала код,
  которого не будет. `refuseUnknownEmail(ctx)` из `/better-auth` в хуке `before`, следом за `codeQuota`, отвечает «Этой почты нет в портале…»;
  заблокированному — тоже сразу, без письма. Свою такую проверку замените ею. Где список адресов — тайна, не ставьте.
  [docs/sign-in.md](docs/sign-in.md#незнакомый-адрес).
- **Вход: шаг кода переживает выгрузку вкладки.** Телефон закрывает вкладку, пока человек в почте, и форма снова просила адрес. Теперь десять
  минут после отправки она открывается сразу на вводе кода. Тест, который запросил код и открыл страницу входа заново, увидит ячейки, а не
  адрес: нажмите «Другой email». В `useOtpSignIn` — `onSent` и `resume`.
- **`createQueryClient`: правка, пришедшая во время первой загрузки, больше не теряется.** vue-query присоединял её к идущему чтению и считал
  старый ответ свежим: экран держал его до следующей правки. Теперь после такого ответа он читает ещё раз. Своё лечение этого места уберите,
  иначе чтений выйдет три.
- **Nuxt UI, вид. Покажите владельцу:**
  - списки `USelect`, `USelectMenu` и `UInputMenu` растут по самому длинному названию, но не шире экрана, а что не поместилось — переносится.
    Свой `content` в теме заменяет заводской целиком: уберите из него ширину;
  - полоса прокрутки тонкая, цвета приглушённого текста, у всего, что прокручивается. Свои `scrollbar-*` и `::-webkit-scrollbar` уберите.
- `UStepper` не сообщает диктору «Step 2 of 5» по-английски. Своё `stepper.slots.root` ради этого уберите.
- **`/storage`: `keyUnder(каталог, адрес)`.** `keyOf` говорит только «файл из нашего бакета». Адрес, который прислал браузер, сверяйте с
  каталогом записи: потом по нему удаляют, и чужой адрес стёр бы чужой файл.
- Код трассировки и отладочной печати Sentry больше не едет в браузер: первый файл страницы легче на 2,3 КБ. Свой `define` ради этого уберите.
- Крестик окна во весь экран и панели справа отступает от выреза лежащего телефона вместе с содержимым.
- **`CLOSED_AUTH_PATHS` закрывает и `/update-user`.** Эта ручка Better Auth пишет `name` и `image` мимо проверок проекта. Правите профиль через
  `authClient.updateUser` — заведите свою ручку. Прежнюю картинку удаляйте, только если она лежит в каталоге этого человека: `image` из базы мог
  прислать браузер.

## 3.5.1

- Уведомление Nuxt UI стоит над экранной клавиатурой и тогда, когда телефон не сдвинул страницу до низа. Раньше оно оставалось под клавишами,
  например на iPad с открытым окном.
- Длинное окно на телефоне кончается над полоской внизу экрана, а не заходит на неё. Лёжа с клавиатурой ему достаётся почти вся видимая часть.
- Страница без каркаса (вход) на повёрнутом iPhone прокручивается к полю: раньше оно оставалось под клавишами.
- Шторка снизу (`UDrawer`) стоит над клавиатурой. Отступ от полоски внизу экрана держите сами: `--safe-bottom`.
- Лёжа во вкладке iPhone, где над клавишами видно меньше 100 px, каркас больше не сжимается: поле пряталось под шапкой.
- Полоса, по которой iOS красит строку состояния, лежит под окнами: на чёрном просмотре фото её было видно серой чертой.

## 3.5.0

- **Новое: телефон и планшет.** Проекту на Nuxt UI экранная клавиатура больше не закрывает поле и не уводит шапку за край; каркас, окна, боковые
  панели и уведомления отступают от выреза и полоски внизу, а строка состояния у значка на экране «Домой» меняет цвет вместе с темой.
  Подробно — [docs/interface.md](docs/interface.md#телефон-и-планшет). Проверьте у себя:
  - `h-screen`, `100dvh` и `min-h-svh` в каркасе и окнах замените на `var(--view-h)`, `env(safe-area-inset-*)` — на `--safe-*`;
  - нужен манифест со `start_url`, иначе значок открывает страницу, с которой его добавили;
  - отступы уже держите сами — `stack: { mobile: false }`.

## 3.4.0

- **Страница входа легче, если макет в проекте один:** заводское `experimental.layoutChunk: false`. Она больше не качает меню и каркас ради
  общих с макетом файлов: до первого показа на 13–28 % меньше JS. Файлов больше, а общий вес с фоновой предзагрузкой выше на
  1–10 %. Уберите свой `layoutChunk` и свой `manualChunks`: второй молча отключает настройку. Есть бюджет критического пути — опустите его. Порядок
  стилей макета и страницы может смениться: важно, если они спорят без `scoped`.
- `/tables/filter-bar`: панель, которую проект убирает через `v-if` вместе с последним чипом, больше не бросает «Cannot read properties of
  null». Обход с `v-show` можно снять.

## 3.3.0

- **`useInfiniteRows`: новые строки встают, когда человек вернулся наверх прокруткой.** Плашка «N новых» оставалась висеть до щелчка по ней или до
  следующего события.
- **Гард `playwright`: одна версия браузера у всех.** `@playwright/test`, `playwright` и `playwright-core` — ровно той версии, что у пакета (сейчас
  1.66.1), в корне и в своих пакетах. Вышла новая — её первым берёт пакет, проект — вслед за ним, вместе с версией.

## 3.2.1

- `/tables/filter-bar`: редактор числа и текста грузится, когда такой фильтр открыли. Странице, где все фильтры — списки, поле чисел не едет.

## 3.2.0

- **Новое: `/tables/filter-bar` — `FilterBar`**, панель фильтров над таблицей на Nuxt UI: `<FilterBar :filters="filters" />` по `useFilters`.
  Замените ею свой мегафильтр. `data-testid` `mega-filter-add`, `mega-filter-option-<ключ>`, `mega-filter-value-<ключ>-<значение>` и класс
  `mega-filter-token` на чипе — прежние. Сервер не знает токенов периода — поставьте `presetAs="days"`. Нужен `@internationalized/date`.
  Подпись периода и суммы на чипе теперь по-русски: `01.12.2026`, `1 000`. Подробно — [docs/tables.md](docs/tables.md#панель-фильтров).
- **Новое: `/tables/sortable-header` — `createSortableHeader`**, заголовок `UTable` с сортировкой из `useListAddress`. Замените свой
  `useSortableHeader`; у значка вместо слова добавьте четвёртым аргументом название колонки. Заголовок — `UButton`: тесты, которые ищут значок
  по тегу, поправьте.
- **Новое: `/money` — `formatByn` и знак белорусского рубля.** `css: ['@mttzzz/nuxt-stack/money/byn.css']` в `nuxt.config.ts` и класс `byn` на
  элементе с суммой: вместо «BYN» виден знак, а копируется по-прежнему «BYN». Подробно — [docs/money.md](docs/money.md).
- `/forms/dispute`: строка «Новый вариант» — `UAlert` вместо своей вёрстки: без полоски слева, значение не жирное. Тест, который искал слова в
  `.dispute`, поправьте. Заглушке `UAlert` в компонентных
  тестах нужны `actions`: кнопки теперь там.
- `useSelectSearch`: `hasMore` — пришло ровно `initialLimit`, остальное найдёт только поиск. Скажите об этом под своим списком.
- Home, End, PageUp и PageDown в `UInputNumber` двигают каретку, а не ставят `min`, `max` и ±10. Свой перехват этих клавиш уберите.

## 3.1.0

- **`/sign-in/form`: код из письма предлагается сразу.** macOS показывала подсказку «Заполнить код из Почты» только после щелчка мимо ячеек и
  обратно: курсор, поставленный скриптом после ответа сервера, она не считает. Теперь он встаёт внутри нажатия «Получить код», а щелчок в пустое
  место страницы зовёт подсказку снова.
- **`/sign-in/form`: адрес запоминается.** После входа он подставлен и выделен в следующий раз, поле названо логином для менеджеров паролей.
- Тесту входа: ячейки кода появляются на странице вместе с запросом, до ответа сервера, но прозрачные. Ждите слов «Код отправлен»:
  фокус в ячейке теперь раньше ответа. Снимок страницы входа в одном браузере дважды покажет подставленный адрес.
  В форме кода есть второй `input[type="email"]`, спрятанный логин для менеджера паролей: поле адреса ищите по подписи.

## 3.0.1

- **`UInputNumber` больше не съедает точку.** В локали с запятой (`ru`) поле молча отбивало точку, а следующие цифры дописывало: из `12.50`
  выходило 1250, вставленное `1234.56` пропадало. Теперь точка становится запятой, при вставке годятся и `1 234.56`, и `1,234.56`. Вставленное
  `1.500` не угадывается — это и полторы тысячи, и полтора: поле остаётся пустым. Родное `<input type="number">` принимало обе записи, поэтому
  менять его на `UInputNumber` можно только с этой версии.

## 3.0.0

- **Удалено: `/sentry/alerts` — `defineSentryAlertHandler`.** Приёма алертов Sentry в пакете больше нет. Удалите у себя
  `server/api/sentry-alert-webhook.post.ts` (с ней сборка упадёт), её тесты и строку в списке ручек, открытых гостю, `sentryWebhookSecret` в
  `runtimeConfig` и `NUXT_SENTRY_WEBHOOK_SECRET` в `.env.test` и дорожке. Секрет в проде — последним, после выкатки. Токен бота и чат снимайте,
  только если проект ничего больше не шлёт через `/telegram`. Отправка ошибок в Sentry и туннель от ручки не зависели.
- **Подсказки `UTooltip` — узкой колонкой.** Готовая пишется одной строкой без предела ширины, и длинный текст тянулся через весь экран. Теперь
  не шире 256 пикселей, с переносом строк; короткие выглядят как раньше. Настраивать нечего. Свои `content` и `text` в `ui.tooltip.slots`
  (`app.config.ts`) заменяют заводские целиком: снимите их или повторите в `content` `h-auto min-h-6 max-w-64`. После обновления замените
  `title` на `UTooltip`.
- **Колесо мыши не меняет число** в поле с фокусом — ни в `UInputNumber`, ни в `<input type="number">`. Страница листается, фокус остаётся,
  событий `blur` и `change` нет. Снимите `UTheme` с `disableWheelChange` вокруг `UApp` и свой плагин `number-wheel.client.ts`; тесты на колесо
  оставьте.
- [Интерфейс — компоненты Nuxt UI](docs/interface.md): чем заменить своё, ловушки, согласованные исключения.

## 2.6.0

- **Новое: `/forms/dispute` — `EditDispute`**, строка под полем формы правки. Поле изменили и человек, и кто-то другой — под ним видно новое
  значение, «Взять» подставляет его, «Вернуть мой» возвращает набранное. Раньше отказ лишь говорил, что поле изменили. Поставьте строку под
  каждым полем форм на `useEditForm`; чужому `id` дайте слова через `text`. Подробно — [docs/forms.md](docs/forms.md).
- `useSelectSearch`: `labelOf(value)` — название значения, не выбирая его; чего нет в выдаче, дочитывает. Для `text` у `EditDispute`.
- `useEditForm`: `disputes`, `take`, `restore` — то же для своего вида. Коллега вернул прежнее значение уже после отказа — «Сохранить» проходит
  сразу.
- **Гард `imgproxy`, если он читает бакет по `https://`:** в проде нужны `IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES: 'true'` и
  `IMGPROXY_MAX_REDIRECTS: '0'`, а не `'false'`. Изнутри кластера адрес DigitalOcean Spaces частный, и с запретом imgproxy отвечал 404 на каждое
  фото. Чужое он по-прежнему не прочитает: источник — один бакет, редиректы выключены. У `s3://` правило прежнее.

## 2.5.0

- **Новое: `/forms` — `useEditForm`**: форма правки отправляет только изменённое, сливает новые данные с набранным, а о чужой правке того же поля
  человек узнаёт до того, как её затрёт. Замените ею свои решения и формы, которые шлют запись целиком. Подробно — [docs/forms.md](docs/forms.md).
- **Новое: `assertNotStale` и `staleRecordError`** в `/errors/server` — 409 `STALE_RECORD`. Свои копии удалите.
- **Новое: `updateSessionUser`** в `/access/client` — своя правка профиля видна сразу, до ответа `/get-session`.
- Журнал и события Sentry: `token=…`, `password=…` скрыты и в своём тексте, вне адреса.
- Необработанный отказ промиса — одна запись в журнале вместо трёх: две лишние печатал Sentry SDK. Проекту со своим входом сервера нужен
  `captureProcessErrors`, иначе такая ошибка видна только в Sentry.

## 2.4.0

- **Новое: `stack.sentry.client: false`** — ошибки только сервера, для сайта без JavaScript: без скрипта в `<head>`, туннеля и `@sentry/vue`. Как
  настроить такой сайт — в [README](README.md#сайт-без-javascript).
- `@sentry/vue` — необязательный сосед. С браузерным Sentry он по-прежнему нужен, и без него сборка падает с объяснением.
- Гард `checkScripts` ждёт `@mttzzz/vue-typecheck` `v0.3.1`: на Windows прежний не находил ни одного `.vue` и был зелёным. Поднимите версию.

- Журнал и события Sentry: ключ, токен и подпись в параметрах адреса скрыты и в своём тексте (`GET https://…?api_key=… failed`), а не только в
  ошибках `$fetch`.
- `stack.deployGuard` за CDN: вкладка, которая до CDN не дотянулась и работает со своего адреса, переживает и следующие выкатки. Раньше каждая
  давала ей 404 и перезагрузку, а набранное терялось. Прежний чанк сервер берёт с CDN сам, настраивать нечего; поду со своей `networkPolicy`
  нужен доступ к CDN.
- Необработанная ошибка процесса (`[unhandledRejection] …`) — тоже одна строка без секретов: раньше её печатали мимо чистки. Проекту со своим
  входом сервера — `captureProcessErrors` из `/server/process-errors`.
- `publish-assets`: нет связи с хранилищем (сбой DNS у раннера) — заливка ждёт её до 5 минут, а не роняет выкатку через секунду.
- `test:down`: `test:server` завершается кодом 0, даже если сервер погашен раньше него.

## 2.3.0

Новые правила гардов; на проде меняются журнал и события Sentry.

- **Секрет прячется и по имени поля**, в журнале и в событиях Sentry: `token`, `password`, `secret`, `authorization`, `cookie`, `apiKey`, `otp` и
  составные (`accessToken`, `x-api-key`, `SMTP_PASS`), в том числе внутри JSON-строки, и пароль в адресе `postgresql://user:пароль@host`. Раньше они
  были видны. Пустая строка видна и сейчас: «токен не задан».
- **Строка базы в отказе Postgres** скрыта: в `detail` он пишет её целиком (`Failing row contains (…)`), а у таблицы сессий там действующий токен. Имена
  столбцов, таблицы и ограничения видны: `Key (email)=([Filtered]) already exists`.
- **Журнал прода: любая `console.*` — одной строкой и без секретов**, а не только логгер. h3 и Better Auth печатают непойманную ошибку сами, в
  десятки строк и целиком. Работает там, где включён `stack.sentry`. Тест собранного сервера, который ищет такую печать по строкам, поправьте.
- **Гард `checkScripts`: `lint:vue`** — `vue-typecheck lint -p .nuxt/tsconfig.app.json`, в pre-push после `typecheck`. `bun lint` в `.vue` правил с типами
  не выполняет и об этом молчит: забытый `await` в компоненте не видел никто. Поднимите `@mttzzz/vue-typecheck` до `v0.3.0`, добавьте команду и разберите
  находки: это код страниц, правки идут через полный прогон.
- Гарды `dockerfiles`, `migrationJob`, `bunVersion` понимают проект без `Dockerfile.host` (`build_mode: docker`): проверяют `Dockerfile` и `.dockerignore`.
- `deployWorkflows: { manual: 'почему' }` — приложение выкатывают только руками. Гард следит, что `push` не вернулся.
- `oxlint.json`: послабления для тестов действуют и в `*.test.tsx`. Комментарии в нём и в `oxlint.program.json` — на английском. Копии обновите.

## 2.2.0

Новые правила гардов: проверки у всех проектов одинаковые. После обновления они покраснеют почти у каждого проекта; на прод не влияют.

- **Гард `checkScripts`: линт, формат и типы — одними командами** и все перед пушем. Скопируйте `scripts` из [docs/checks.md](docs/checks.md), поднимите
  `@mttzzz/vue-typecheck` до `v0.2.1`, уберите другие линтеры и форматтеры.
- **Гард `lintConfig`: основа — общий `oxlint.json`, и линт видит весь код**, тесты и скрипты тоже. Уберите их из `ignorePatterns`; чужое и сгенерированное
  назовите с причиной: `lintConfig: { ignored }`. Начните с `no-floating-promises`, руками, через `await`: свой помощник без него зелёный при любой поломке.
- **`lint:fix` — без `--fix-suggestions`**: тот прятал забытый `await` под `void` и менял исходный объект вместо копии (`Object.assign` в `map`). Просмотрите `void …` в тестах, их могла поставить автоправка. Порядок
  перевода — в [docs/checks.md](docs/checks.md).
- **Гард `lintConfig`: общие правила не ослаблены.** Снятое или пониженное правило верните или назовите с причиной: `lintConfig: { weakened }`.
- `oxlint.program.json` — добавка к `oxlint.json` для программ командной строки и служб без Nuxt: разрешает `no-console` и `no-await-in-loop`.
- `oxlint.json` больше не держит `oxc/no-map-spread`: правило советовало менять исходный объект. Прежние `Object.assign(item, …)` в `map` просмотрите там,
  где объект ещё кому-то нужен: в кеше запросов, в общей константе, в образце теста.
- `oxlint.json` снимает для тестов и скриптов правила, которые в них норма. Комментарии `oxlint-disable`, ставшие лишними, линт назовёт сам.
- Серверный логгер пишет в проде одну запись одной строкой: `[jobs] упало { queue: "mail", attempt: 2 }`, стек ошибки — через `\n`, без кадра
  исходника. Раньше сборщик логов резал запись на строки, и по сообщению не находились её поля. Запрос к журналу или правило алерта, которые ищут поле
  отдельной строкой, поправьте.
- `createCodeQuota({ db })` — предел писем с общим счётчиком в Postgres, для нескольких подов без Redis. Таблицу ставит шаг мигратора `codeQuotaSchema()` из
  `/better-auth/migrate`. Со счётчиком в памяти предел у каждого пода свой.
- `/access/server` отдаёт `refuseUnstorable(event, handler)` — для своей обёртки поверх `protect`: нулевой байт, дошедший до Postgres, — 400, а не 500.

## 2.1.1

- `/sign-in/form`: ячейки кода и поле адреса краснеют, только когда сервер отверг сам код или адрес. Обрыв, лимит и сбой сервера — отдельной строкой под
  полем: введённое ещё годно. Для своей формы — `isEmailRejected` в `useOtpSignIn`.
- `/sign-in/form` проверяет адрес тем же правилом, что Better Auth: о запятой в конце или двух точках говорит сразу, без запроса.
- `/sign-in/form`: отказ по пределу говорит, сколько ждать, и на шаге адреса, а не только у кнопки повтора.
- `/sign-in/form`: у названия больше не срезает хвосты букв, если они у шрифта длинные.
- `/access/server`: нулевой байт, дошедший до Postgres из тела, адреса или имени файла, — 400 «Недопустимый символ в запросе» вместо 500 и события в
  Sentry. Действует под `defineProtectedEventHandler` и `defineAuthenticatedEventHandler`.

## 2.1.0

- **Новое: `/sign-in/form` — страница входа целиком** на Nuxt UI: адрес, код, отказы под полем, повтор, возврат, светлая тема. От проекта — название или
  логотип, фон и вызовы клиента. Замените ею `signin.vue` вместе со своими стилями, проверкой адреса и подписью паузы. Что изменится для людей:
  код уходит сам на шестой цифре, под ним — «Проверьте папку «Спам»» (`codeHint`), причина отказа стоит под полем, а не в тосте. Макету страницы — `layout: false`;
  плагин сессии, который узнаёт страницу входа по макету, переведите на `access: 'public'`.
- **Новое: `/mail/code-letter` — письмо с кодом**: тема, HTML и текст, без зависимостей. Замените им свой шаблон; если других писем нет, `nuxt-email-renderer`
  больше не нужен.
- **Новое: `createCodeQuota` в `/better-auth`** — предел писем с кодом на адрес, 10 в час и 30 в сутки. Лимитер Better Auth адресата не знает. Подключите в
  `hooks.before`.
- `/sign-in`: адрес, который не принял Better Auth (`INVALID_EMAIL`: запятая в конце, две точки), назван ошибкой в адресе, а не «Не удалось отправить код».
- `/test/component`: `mockNuxtRuntime` и файл `stubs` подменяют и `nuxt/app` — его берут библиотеки; `ref` на компонент из `#components` ведёт на
  зарегистрированный тестом.
- Подробно — [docs/sign-in.md](docs/sign-in.md).

## 2.0.3

- `/operations`: когда ручка передала `body`, длина настоящего тела в базу не пишется: в нём бывает секрет.
- `/tables`: смена поиска, сортировки или фильтра с конца списка больше не просит сразу и вторую страницу.
- `/sessions` работает и без плагина `admin` Better Auth: колонка `impersonatedBy` необязательна.
- `/sign-in`: `useOtpSignIn` отдаёт `digits` — код числами. **Поставьте `UPinInput` `type="number"` и `v-model="digits"`**: без этого телефон открывает
  буквенную клавиатуру, а вставленный «012 340» теряет последнюю цифру.
- Sentry: отметка сеанса для Release Health уходит раз на загрузку страницы, а не на каждую смену адреса вместе с поиском и фильтрами. Запросов в
  туннель станет заметно меньше; число сеансов в Release Health упадёт, это не потеря людей.

## 2.0.2

- **`/access/server`: вышедшего из «войти как» и вошедшего заново больше не выбрасывает на форму входа.** Запоздавший запрос с прежней cookie получал
  401 вместе с её удалением, и оно стирало новую. Теперь 401 обёрток не несёт `Set-Cookie`; мёртвую cookie убирает `/get-session`. Продление
  живой сессии уходит как раньше. Тест, который ждёт удаления cookie в 401 своей ручки, поправьте.
- Пакет объявил `sideEffects`: импорт одной функции больше не тянет в сборку всю часть. `clearListCache` на старте приложения раньше вносил в
  entry строки, фильтры и поиск селекта.
- `/tables`: после смены фильтра зависший запрос прежней выборки держит новую не дольше 3 секунд, раньше — до 20.
- `/tables`: `suspendInvalidation(ms, { drop: true })` выбрасывает эхо своей правки, а не откладывает его.
- `/tables`: пустой переключатель (`?status=` в адресе или `''` со страницы) — это «все», в запрос он не уходит.

## 2.0.1

- `/operations/client`: вкладка забывает ключ через 10 минут после последней попытки. Раньше такое же действие час спустя (снова «ок» в чат)
  получало ответ прежнего, если тот до вкладки не дошёл: человек видел «готово», а действие не выполнялось.
- `/operations`: `runOnce`, `runOnceInTransaction`, `replayOperation` и `operationKey` принимают и событие `nuxt/server`, и собранное руками в тесте.
- **`/sessions`: `revoke(user, current, id)`** — вторым аргументом теперь `event.context.session`. `revoke` и `revokeOthers` из уже завершённой сессии
  отвечают 401: с `session.cookieCache` она ещё до 5 минут проходила обёртку ручки и могла завершить живые сессии человека.
  В [docs/sessions.md](docs/sessions.md) бан кончает сессии из хука `user.update.after` (после `banUser` список уже пуст), а `endImpersonated` зовут
  по правам новой роли, а не по факту её смены.
- `/sessions/device`: версия iOS у Edge — полная; встроенные браузеры Instagram, Facebook и Google названы по имени, без версии.
- `/version`: ошибка, которую показал блоком `<NuxtErrorBoundary>`, больше не перезагружает вкладку: набранное рядом терялось.
- `/query`: страница, открытая уже без сети, перечитывает упавшее, когда сеть вернулась.
- `/errors`: `describeFailure` не теряет `details` и слова отказа, брошенного в том же процессе (`createAppError`, `createError`).
- `/lists`: `runSelect({ query, user }, options)` — селект для ручки со своей обёрткой, как `runList`; `dayBounds({ from, to }, zone)` — дни фильтра
  моментами `[from, to)` для сервиса, который фильтрует сам.
- `/tables`: у списков с `strategy: 'offset'` строка на стыке страниц больше не пропадает, когда список обновился, пока ехала следующая страница.
- `/live/redis`: короткий обрыв Redis больше не заводит событие в Sentry. О долгом сообщает клиент Redis.
- Текст 404 на неизвестный `/api/**` понятен и чужой системе, ошибившейся адресом. Код `ROUTE_NOT_FOUND` прежний.
- `/test/unit`: `allowDatabase({ direct: 'хост:порт' })` открывает файлу и прямой адрес базы мимо пулера — для ролей, которые заводит сам тест.
- `/test/component`: `$fetch` из файла `stubs` получают и `/tables` с `/operations/client`, как из `mockNuxtRuntime`.

## 2.0.0

Одиннадцать новых частей вместо копий в проектах. Новый подпуть, который не импортировали, ничего не меняет.

**Меняется само, без единой строки в проекте:**

- приложение во фрейме перестаёт открываться, пока не задан `stack.headers.frameAncestors`: защитные заголовки включены сразу;
- `$fetch` приложения больше не повторяет запросы;
- неизвестный `/api/**` отвечает 404 вместо 200 с HTML;
- сборку опрашивает пакет, а не Nuxt;
- статика сжимается, а новые гарды могут покраснеть;
- у сессии запроса появился `id`: тип `SessionRead` его требует, добавьте `session.id` подделкам в своих тестах;
- команда Redis без ответа 5 секунд рвёт соединение (`createRedisClient`): `BLPOP` и `XREAD BLOCK` нужен свой `socketTimeout`;
- выключение ждёт работу, оставленную через `event.waitUntil`.

### Заводские настройки, заголовки, линтер и новые гарды

- **Новое: заводские настройки.** Модуль сам ставит пресет `bun`, выключает автоимпорт сервера, добавляет `modules/**` в `nitro.ignore` и `bun`
  в `builtinModules`, сжимает статику и сканирует иконки в `.ts`.
  - Что поменять: убрать из `nuxt.config.ts` то, что повторяет эти значения.
  - Кто статику не сжимал, теперь сжимает; не нужно — `nitro.compressPublicAssets: false`.
- **Новое: защитные заголовки, включены сразу** (`stack.headers`).
  - **Приложению во фрейме задайте `headers.frameAncestors`, иначе оно перестанет открываться.**
  - Свой middleware, плагин или `routeRules` с этими заголовками больше не нужны; пока они есть, они главнее. **Убираете
    строже пакетных — перенесите строгость в том же коммите:** было `DENY` или `'none'` — задайте `frameAncestors: ["'none'"]`, а HSTS с
    `includeSubDomains; preload` оставьте своим заголовком: пакет ставит его без них.
  - Своя `Content-Security-Policy` без `frame-ancestors` получит вторую, только с ним: браузер исполняет обе.
- **Новое: общий конфиг линтера** `oxlint.json` для `extends`.
- **Новое: гарды** `mutationFrames`, `iconNames`, `emailCase`, `devSignIn`, `laneReset`, `manifestReload`, `formatConfig`.
  - `mutationFrames` включается настройкой; остальные работают сразу и могут покраснеть: чинить или `{ skip: 'причина' }`.
  - `laneReset`: эталонные блоки добавляйте в свой `lanes/db-reset.sql`, а не заменяйте им файл — ваши блоки пропали бы.
  - `laneContract` ищет токены ботов не только в `.env.test`, но и в `runtimeConfig` и коде `server/`: погасите найденный в `[env]`
    дорожки или назовите в `laneContract.telegram` с причиной.
  - `emailCase`: замена уникального индекса по `email` на `lower(email)` сломает `on conflict (email)`; прежний индекс с
    `check email = lower(email)` проходит. Не засчитывает частичный (`.where`) и составной индекс: уникальность среди неудалённых — это `{ skip: 'причина' }`.
- `lintConfig` понимает `extends`; с ним требует в самом конфиге `env`, `ignorePatterns` и `reportUnusedDisableDirectives`.
- `serverImports` не требует `nitro.imports.autoImport: false` у проекта с этим модулем.

Подробно — [docs/defaults.md](docs/defaults.md).

### Ошибки запросов и клиент vue-query

- **Изменение поведения: `$fetch` приложения больше не повторяет запросы** (было: GET — один раз при обрыве, 408, 409, 425, 429, 500, 502–504).
  Чтения мимо vue-query, которые полагались на этот повтор (таблицы, ленты, справочники), оберните в `retryRead`; свои `retry: false` в `queryFn`
  можно убрать. Ищите и чтения с `retry: false` в настройках vue-query (`useQuery`, фабрики запросов): повторял их только `$fetch`, теперь не
  повторит никто. `useFetch` и `useAsyncData` страницы, которую рисует сервер, тоже остались без повтора, и повторить за неё некому:
  верните `retry: 1` в вызов. Оставить как было — `stack.keepFetchRetry: true`.
- Новое: `/errors` — `describeFailure`, `createFailureText`, `MalformedResponseError`, `timeoutSignal`, `NETWORK_ERROR_MESSAGES`. Замените ими
  свои разборы ошибки `$fetch` (`getFetchErrorMessage`, `classifyFetchError`, `getAppError` в браузере). Что изменится на экране:
  - технические строки (`[GET] "/api/…": 503`, `Failed to fetch`, `Validation failed`) не показываются, `fallback` снова достижим;
  - английский текст сервера без метки `data.code` не показывается; свои такие тексты переведите;
  - POST без ответа говорит «неизвестно, выполнилось ли действие», а не «ошибка»;
  - статус 500 на обрыве не выдумывается: у сбоя без ответа `status` нет;
  - слова своего `throw new Error('…')` по-русски показываются (вид остаётся `bug`, в Sentry такая ошибка идёт, как шла): `catch` с
    `error.message` замените на `failureText`, а служебные тексты не для человека («плагин ещё не выполнился») напишите по-английски;
  - отмена (`aborted`, без слов) — только по погашенному сигналу запроса. Голый `AbortError` считается обрывом: свою отмену посреди ответа,
    `navigator.share` и диалог файла проверяйте сами (`signal.aborted`, `error.name`) до `failureText`.
- Новое: `/errors/server` — `createAppError` и семейство с прежними подписями, `conflictFromUnique`. Меняется только импорт. Отличия от копий:
  - ошибка — `HTTPError` из h3 (была из `createError`): `statusCode`, `message`, `data` на местах, тело то же. В голом `bun test` обёртки
    `nitro/h3` отдают текст и код, а не `unhandled`;
  - `cause` — ровно переданная ошибка или `undefined`; `statusText`, заголовки и `unhandled` причины в ответ не берутся;
  - `internalAppError` кладёт исходную ошибку в `cause`: в Sentry она видна связанной;
  - `createAppError` не выдумывает `code`; подпись `unauthorizedAppError` — сообщение необязательно.
- Новое: `/query` (нужен `@tanstack/vue-query`) — `createQueryClient`, `shouldRetry`, `retryRead`, `readAfterWrite`. Замените свой
  `query-client.ts`. Что изменится:
  - запись без сети отказывает сразу, а не ждёт и уходит сама;
  - чтение без сети тоже отказывает сразу, без `isPaused`: панели «нет сети» переведите на `describeFailure(error).offline`; когда сеть
    вернулась, упавшее перечитывается само (`refetchOnReconnect`), свежие данные не трогаются;
  - свой `refetchOnReconnect` уберите: из `defaultOptions` пакет его не принимает, а `false` в отдельном `useQuery` оставит упавшее без сети
    чтение с ошибкой навсегда;
  - `staleTime` и `refetchOnReturn` надо задать;
  - пауза повторов получает разброс 50–100 %, а срок запроса повторяется, как и обрыв.
- Вес в brotli без `vue-query`: `/errors` — около 1,4 КБ, `/query` вместе с ним — около 1,9 КБ.

Подробно — [docs/errors.md](docs/errors.md).

### Новая версия во вкладке и неизвестный `/api/**`

- `/version`: `useNewVersion({ notify, canReload? })` и `whenBuildChecked()`. Свой опрос сборки вместо опроса Nuxt: тот умирал на первом сбое
  сети. Тост и перезагрузка — только когда все поды уже отдают новую сборку; после ошибки перезагружает лишь сломанная отрисовка, а не отказ
  запроса, и подов она проверяет сразу. В entry — около 2,8 КБ brotli вместе с разбором отказа из `/errors`.
- Полная загрузка на переходе после выкатки идёт, когда прежняя страница уже снята: страница с несохранённым больше не спрашивает дважды, а
  новая не запрашивает данные в старом документе.
- Неизвестный `/api/**` и чужой метод живого пути — JSON 404 `ROUTE_NOT_FOUND` вместо 200 с HTML. `guestAccess` эту ручку не обходит.

Что поменять в проекте:

- Свой опрос сборки, пробы подов, слушатели `app:manifest:update` с тостом или окном и их тесты — замените на `useNewVersion` и удалите. Хук
  по-прежнему зовётся, когда поды сошлись на новой сборке.
- `experimental.checkOutdatedBuildInterval`: интервал пакет больше не читает, строку с ним (и `false` для dev) уберите. `false` для прода
  оставьте, пока не дали `canReload`: без неё переход полной загрузкой включится.
- Свой `server/api/[...].ts` (или `[...path].ts`), который только отвечает 404, удалите: код ответа пакета — `ROUTE_NOT_FOUND`, поправьте тесты и клиент, которые
  ждали свой.
- Тесты, которые ждали 200 или HTML от неизвестного `/api/**`, теперь получают 404.

Подробно — [docs/version.md](docs/version.md).

### Вход по коду

- `/sign-in` — новое: `authCall` (вызов Better Auth, который не бросает и не выдаёт отказ за успех) и `useOtpSignIn` (форма входа по коду).
  Заменяют свои копии: обрыв сети на шаге кода больше не оставляет кнопку крутиться, английские тексты и тост с `Failed to fetch` уходят.
  Вид формы остаётся ваш.
- `/access/client`: `definePageMeta({ access: 'public' })` — открытая страница; `signInRedirect(to)` читает это сам. `required` работает
  по-прежнему и главнее. Замените условие по макету или по адресу: пометьте открытые страницы (и страницу входа, если по признаку решает ещё
  и ваш плагин сессии) и уберите второй аргумент.
- `stack.access.publicPages` — открытые адреса страниц, добавленных модулями.
- Гард `publicPages`: список открытых страниц с причинами. Пока ни одна страница не помечена и настройки нет, он зелёный; перешли на
  `access: 'public'` — назовите их в `stackGuards`.
- **Возврат после входа на `/api/…`** (`/access/client`): вкладка идёт на главную, а когда та показана, браузер открывает адрес. Раньше на
  ответе-файле она оставалась на странице входа, и обновление качало файл снова. Свой обход (`external: true` для `/api/`) уберите.
- Страница с `access: 'public'` и `ability` разом — ошибка.

Подробно — [docs/sign-in.md](docs/sign-in.md).

### Сессии и устройства

- **Новое: `/sessions`** — `createSessions`: список без токенов, отзыв по `id` (чужой — 404), «выйти на других устройствах», конец всех сессий при бане и
  удалении вместе с входами «как», открытыми этим человеком, потолок устройств и один `onEnded` для сокетов.
- **Новое: `/sessions/device`** — `describeDevice(userAgent, platformVersion?)`.
- **Новое: `CLOSED_AUTH_PATHS` и `REVOKE_OTHER_SESSIONS_PATH`** в `/better-auth`: `/list-sessions`, `/admin/list-user-sessions` и отзыв по токену отдают
  404 через `disabledPaths`.
- Что поменять проекту:
  - свои ручки списка и отзыва заменить на `createSessions`; страница отзывает по `id` и узнаёт свою сессию по `current`, а не по токену;
  - отзыв по токену в своём коде (`auth.api.revokeSession`) и кадры, называющие токен, перевести на `id` из `onEnded`;
  - `disabledPaths: CLOSED_AUTH_PATHS`, а `REVOKE_OTHER_SESSIONS_PATH` — выпуском позже перехода на `revokeOthers`;
  - после бана и удаления звать `endUser`, после записи роли без права на вход «как» — `endImpersonated`;
  - в `onEnded` закрывать сокеты `session:<id>` из списка и канал `user:<userId>` (после `banUser` и удаления список пуст), а для выхода и ручек
    Better Auth — тем же из хука `databaseHooks.session.delete.after`; код 4000, не 4401: иначе ответ, удаляющий cookie, может стереть только
    что поставленную; подов несколько — `close` моста (`createLiveBridge` из `/live/redis` или свой): `live.close` действует только на своём;
  - с `session.cookieCache` — проверять строку сессии в базе в `authorize` сокета, иначе отозванная сессия получает сокет без срока;
  - свой разбор User-Agent (и `bowser`) заменить на `describeDevice`: вместо «Неизвестный браузер» — `null`, вместо `deviceType` — `kind`, значка нет,
    версия браузера без хвоста нулей, а Windows и macOS без подсказки — без номера версии;
  - свой middleware с `Accept-CH` удалить.

Подробно — [docs/sessions.md](docs/sessions.md).

### Списки на сервере

- Новое: `/lists` (нужны `drizzle-orm` и `zod`) — `defineListHandler`, `runList`, `parseListQuery`, `encodeCursor`, `decodeCursor`,
  `defineSelectHandler`, `searchWhere`, `containsPattern`, `enumArray`, `idArray`, `boolArray`, `intFilter`, `dateRange`, `dateRangeWhere`.
  Замените им свои хелперы бесконечной выдачи, курсор, разбор фильтров, поиск и фабрику селектов вместе с тестами. Что меняется в вызовах:
  - `idColumn` → `id`, `sortable` → `sort`, `filterSchema` → `filters`, `defaultLimit` → `limit`; `scope: { viewAllPermission, where }` →
    `scope: (ctx) => SQL | 'all' | undefined`;
  - `extractCursor` убран: спредьте `ctx.columns` в select; `keysetFilter` и `scopeFilter` → `ctx.where(…)`, счётчик — `ctx.countWhere(…)`;
    `skip` теперь всегда число;
  - `nullsLast` убран: пустые значения — по `column.notNull`, и всегда в конце; колонке из другой таблицы нужен `nullable`; колонкам времени —
    `precision: 3`;
  - **пересоздайте индексы с `nulls first` / `nulls last` на колонках `NOT NULL`**: запрос их больше не использует. Колонке с `NULL`, по которой
    сортируют по убыванию, нужен `desc nulls last` (прежнее умолчание было `nulls first`). Поиском по `nulls` нашлись не
    все: `.desc()` в схеме drizzle сам создаёт `DESC NULLS LAST`;
  - фильтры дат: вместо `applyDateRange` / `buildDateRangeWhere` — `dateRangeWhere` с обязательным `kind` на каждой колонке. Только
    `YYYY-MM-DD` (время в `dateFrom` — 400); границы пресетов на колонке времени передавайте `Date`, на колонке без времени — днями
    (`presetDays`): `Date` там — ошибка. **Где день считался по UTC, а стал по зоне, выборки и суммы изменятся**;
  - страницы с номерами (`mode: 'page'`) открываются до смещения 10 000, дальше — 400 `TOO_DEEP`: большим спискам задайте `maxDepth` у
    сортировки, кнопку «в конец» стройте по `lastPage` из ответа;
  - `numeric` и `bigint` в `mode: 'number'` можно сортировать курсором (значение берётся текстом); id `bigint` за 2^53 — только `mode: 'bigint'`
    или `'string'`;
  - `allEnumValues` не нужен (`enumArray` берёт массив), `boolString` → `boolArray`, `intRange` → `intFilter`;
  - селекты: `findItems` / `mapItem` / `findSelectedItems` → `table`, `id`, `search`, `scope`, `toItem` (или `load` / `byIds`); `selectedId`
    больше не читается — шлите `selectedIds`; выбранное по id теперь проходит права; размер по умолчанию 20 — где было 100 или 200, задайте
    `limit`; мусор в `limit` — размер по умолчанию и число вне 1–200 — ближайшая граница, а не 400 (тесты, ждущие 400, поправьте); прочие
    параметры адреса — через `filters`;
  - отказы: 400 `INVALID_QUERY` и `TOO_DEEP`; негодный курсор и смещение — первая страница, а не 400.
- Формат курсора прежний. Вкладка, открытая во время выкатки, на списке с пустыми значениями может пропустить строки до перезагрузки списка:
  они переехали в конец.

Подробно — [docs/lists.md](docs/lists.md).

### Таблицы и фильтры на экране

- Новое: `/tables` — `useInfiniteRows`, `clearListCache`, `useListAddress`, `useFilters`, `parseFilter(s)`, `serializeFilter(s)`,
  `filterLabel`, `filterKeys`, `foreignQuery`, `useListScroll`, `useSelectSearch`; `/tables/date-presets` — `DATE_PRESET_VALUES`,
  `DATE_PRESET_LABELS`, `isDatePreset`, `presetDays`, `presetBounds`. Вес в brotli (без Vue): весь подпуть — 7,4 КБ, только строки — 3,2 КБ,
  только фильтры — 4,3 КБ, пресеты — 1 КБ. В entry приложения ничего из него не попадает, пока не импортирован.
- Что заменить в проекте (вместе с тестами): `useInfiniteTable`, `useInfiniteTableQuery`, `useInfiniteTableRows`, `merge-head-page`,
  `infinite-table-cache`, `useMegaFilter`, `utils/mega-filter/*`, реестр типов (кроме компонентов редакторов), `mega-filter-helpers`,
  `date-presets`, `useAsyncSelectSearch`. Что меняется в вызовах и поведении:
  - `useInfiniteTable({ endpoint, filters, … })` → `useFilters` + `useListAddress` + `useInfiniteRows`; `invalidateOn` и сокет — в проекте:
    на событие `rows.refreshHead()` (в окне тишины после своей правки оно не выбрасывается, а ждёт его конца; в скрытой вкладке только
    запоминается и читается один раз при возврате — свою проверку видимости уберите);
  - `error` → `failure` (`Failure`, текст — `createFailureText`), «Повторить» → `retry()`; `loadMore()` после сбоя молчит;
  - `forceQuery` → добавьте в `query` строк; `tz` — туда же; `sortWhitelist` → `sortKeys`, `tabs.key` → `tabKey`;
  - `updateSort` → `setSort` / `toggleSort`; `selectedRow`, `openDrawer`, `closeDrawer`, `loading`, `dimmed` — в виде проекта
    (из `status` и `stale`);
  - `useAsyncSelectSearch` → `useSelectSearch` с теми же опциями; `valueKey`, `labelKey` нет; `setSelectedByValue` дочитывает значения вне
    выдачи и не теряет их;
  - `modelValue` селекта — в обе стороны: значение, пришедшее в форму позже списка, выбирается само; `''` и `null` — не выбрано;
  - **открытие (`openRef`) значение формы больше не стирает.** Окно, которое само свои поля не сбрасывает, откроется с выбором прошлого раза и
    активной кнопкой: проверьте каждое окно с `openRef` и `modelValue` и очищайте поля в нём;
  - `isInitialized` селекта на повторном открытии не гаснет, при отказе не поднимается: наблюдатель за ним, ставящий значение, замените на
    `modelValue`;
  - **селекты больше не обновляются по кадрам сокета**: выдача не лежит в кеше vue-query. Передайте `openRef` — каждое открытие читает
    заново — и уберите ключи селектов из обработчиков кадров;
  - запоминаются только фильтры, выбранные человеком: переход по ссылке память не перезаписывает;
  - ручка списка не на `/lists` без `nextCursor` в ответе — это одна страница;
  - типов фильтров `combobox` нет; свои типы через реестр не регистрируются — редактор выбирается по `definition.type`;
  - **запомненные фильтры один раз обнулятся** там, где ключ был по `route.path`;
  - «Назад» и ссылка на ту же таблицу подменяют фильтры, поиск и сортировку;
  - снятый фильтр с `defaultValue` не возвращается: в адресе появляется пустой ключ (`status=`). Пишете адрес сами — берите
    `filters.addressFilters`, а `apiFilters` оставьте запросу.

Подробно — [docs/tables.md](docs/tables.md).

### Живое соединение

- Новое: `/live` — `defineLiveSocket`, и `/live/client` — `useLiveSocket` (877 байт в brotli без Vue). Замените ими свою ручку сокета, реестр
  соединений, лимиты и клиента на `useWebSocket` из VueUse. Что изменится:
  - отказ сессии и права — HTTP-ответом до открытия, а не кодом закрытия после него; свои коды «сессию не прочитали» не нужны;
  - отозванную сессию сервер закрывает сам (`close(channel, { code: 4000, where })`), а не просит вкладку кадром: токенам в кадрах места нет;
  - после 4401 и 4403 клиент зовёт `onRefused` и раз в 30–60 с пробует снова: отказ держит `authorize`, а не код закрытия;
  - `send` и `close` действуют только на своём поде. Подов несколько и своего моста нет — `createLiveBridge` из `/live/redis` (нужен
    `ioredis`): после любого разрыва с Redis он закрывает сокеты пода, и экран перечитывается. Мост с версиями кадров остаётся вашим, и
    команда закрытия идёт через него же;
  - новый метод `closeAll(code)` — закрыть все сокеты процесса;
  - в `query` у `useLiveSocket` передавайте id сессии: новая сессия подключается сразу, а не после паузы отказа;
  - с cookie-кешем Better Auth `authorize` проверяет строку сессии в базе;
  - `pong` отвечает пакет: свой ответ в `message` уберите, дослать что-то вслед — в `onMessage`;
  - кадры клиента сверх 10 разом и одного в секунду не доходят;
  - `Origin` другого хоста получает 403;
  - чтение сессии берётся из `defineSessionPlugin`, заблокированному — 403.
- `/access/server`: в `event.context.session` появился `id` — им называют канал сокета и отзывают сессию. Подделкам сессии в своих тестах добавьте его.

Подробно — [docs/live.md](docs/live.md).

### Ключ операции

- Новое: `/operations`, `/operations/client`, `/operations/migrate` — ключ операции: повтор записи получает ответ первой попытки, а не выполняет
  работу дважды, в том числе после сбоя `reply` и оборванного COMMIT. Нужен `drizzle-orm`.
- Чтобы включить: шаг `operationsSchema()` в мигратор (при отдельной роли подов — `{ appRole }`), `createOperations({ db })`, в ручках записи —
  `runOnce` или `runOnceInTransaction` после проверки входа, а проверки баланса и остатка — внутрь `run`; в браузере — `const { run } = useOperation()` и `run('/api/orders', { body })`.
- Свой `useIdempotencyKey` на `crypto.randomUUID` замените `useOperation()`: `randomUUID` нет на `http`.
- Ключ отпускают только удача и отказ, который сервер пометил его исходом: 503 сессии, 401, 429 и обрыв его оставляют, а закрытая и открытая
  заново форма шлёт прежний. Свой клиент API обязан отдавать ответ в ошибке (`error.response`), иначе после отказа то же действие повторит отказ.
- Действие для вкладки — метод, адрес с `query` и тело: различающее действия не кладите в заголовки. Буфер, поток, `Blob`, кусок файла и прочее,
  что по содержимому не сравнить, — одно действие только с тем же объектом.

Подробно — [docs/operations.md](docs/operations.md).

### Telegram и алерты Sentry

- Новое: `/telegram` — `createTelegram` и `callBotApi`. Свои отправители `sendMessage` замените им. Что изменится: у отправки есть общий срок,
  отказ виден в журнале и в ответе `send`, длинный текст не теряется, а обрезается.
- Новое: `/sentry/alerts` — `defineSentryAlertHandler`. Замените им `server/api/sentry-alert-webhook.post.ts` и его тесты. Отличия от копий:
  - без секрета — 503 без события (где был `throw` с 500, было событие, которое алертом возвращалось в ту же ручку);
  - подпись и предел 1 МиБ проверяются до чтения тела; подпись сравнивается за постоянное время;
  - закрытие, архив и назначение issue больше не приходят алертом: из вида `issue` отправляются только `created` и `unresolved`;
  - ответ — `{ ok: true }` (где был `{ success: true }`), Sentry получает его раньше Telegram;
  - ссылка берётся из `web_url` или `permalink`; если их нет, вместо ссылки, собранной по адресу организации, в сообщении короткий номер issue.

Подробно — [docs/telegram.md](docs/telegram.md).

### Тестовый набор

- `/test/unit`: прелоад юнитов — без сети и с базой только по `allowDatabase()`. **Замените свой юнит-прелоад на `unitPreload()`**, оставив в
  нём только своё окружение. Подключайте его в скрипте юнитов, а не в `bunfig.toml`: оттуда он закрыл бы сеть и интеграционным. Проверьте:
  - файлы с настоящей базой зовут `allowDatabase()` и берут адрес из его ответа: `POSTGRES_URL` прелоад подменяет. Пропуск «нет базы»
    (`describe.skipIf`) уберите — без базы такой файл теперь падает;
  - имя базы кончается на `_dev`, `_test` или `_w<N>`;
  - тест, ходивший в Redis или хранилище дорожки по сети, упадёт: дайте ему двойник или унесите в интеграционные;
  - `Bun.SQL` тоже закрыт: чужой адрес — отказ, `Bun.sql` и клиент без адреса ведут в никуда.
- `/test/component`: прелоад компонентных тестов, заглушки рантайма Nuxt и `mockNuxtRuntime`. **Удалите свой разбор импортов.** Вместо списка
  каталогов авто-импорты берутся из `.nuxt` (`nuxt prepare` обязателен), дочерние компоненты проекта теперь рендерятся по-настоящему, вместо
  своей пары «заглушка + mock» хватает `mockNuxtRuntime`; свою заглушку с состоянием передайте в `stubs`. `cleanup` testing-library и Pinia
  остаются в вашем прелоаде.
  - Заглушки через `globalThis` (`Object.assign(globalThis, { reloadNuxtApp, useState })`) не действуют там, где имя подставлено импортом. Рантайм
    Nuxt переносите в `mockNuxtRuntime`, имя библиотеки (`useWebSocket`, `useIntervalFn`) — в `mock.module` самой библиотеки.
    `defineNuxtPlugin` и `defineNuxtRouteMiddleware` заглушать не нужно. `$fetch` из `mockNuxtRuntime` получают и `/tables` с
    `/operations/client`.
  - Дочерние компоненты импортируются как в сборке, даже заменённые в `global.stubs`. Есть в цепочке `@nuxt/ui/components/prose` или другой модуль
    библиотеки с `#imports` — замените его `mock.module` до импорта страницы.
- `/test/e2e`: `standTest` — браузер не выходит за пределы стенда и тест падает на ошибки страницы; `criticalPathBudget` — замер критического
  пути. **Замените свои копии.** Тесты с `console.error`, которые вызваны намеренно, называют их в `expectedErrors`, чужие адреса — в `allow`.
  Отказ своего сервера ресурсу или сокету называть не нужно. Синхронные `<script src>` теперь входят в бюджет JS: потолок, возможно,
  придётся поднять.

Подробно — [docs/tests.md](docs/tests.md).

### Сервер и Redis

- `/server/shutdown`: выключение ждёт и работу, оставленную через `event.waitUntil`, в пределах того же `requestsTimeoutMs`. Раньше под выходил
  сразу после последнего ответа, и начатая отправка терялась.
- `/server/requests`: `waitForBackgroundWork` и учёт запросов — проекту со своим входом сервера.
- `/redis`: у клиентов `createRedisClient` появился `socketTimeout` 5 секунд. Раньше узел, умерший без закрытия соединения, держал команды до
  TCP-таймаута. Простаивающих подписчиков срок не касается; командам, которые ждут дольше
  (`BLPOP`, `XREAD BLOCK`), задайте свой `socketTimeout`.

## 1.4.1

- `stack.deployGuard`: после выкатки открытая вкладка перезагружается только при переходе на другую страницу. Раньше хватало буквы в поиске,
  фильтра или панели, если они пишут себя в адрес: терялись набранный текст, фокус и открытая форма.

## 1.4.0

- `/access/client`: вход с возвратом туда, куда человек шёл. `signInRedirect(to, { required })` — для глобального middleware,
  `useSignInReturn({ route, navigate, busy })` — для страницы входа, `returnPath(value)` — проверенный адрес из `?redirect=`. Страница входа —
  `/auth/signin`. Обновление само ничего не меняет: замените функциями свои копии.
  - Вошедшего страница входа ведёт по `?redirect=`, а не на главную; вошёл в соседней вкладке — форма замечает это сама.
  - Чужой адрес в `?redirect=` (`//хост`, `/\хост`, то же с пробелом внутри) и сама страница входа — это главная: круга нет.
  - Шаг подключения по OAuth (`?sig=…`) проверять у себя больше не нужно: с него не уводят.
  - Все страницы, открытые без входа, назовите в условии `required`, в том числе не на макете входа: иначе гость уйдёт с них на вход.
  - Страница с `required: false` ответа о сессии не ждёт. Если она на него рассчитывала, пусть дождётся сама — `waitForSession`.

## 1.3.1

- `/jobs`: выполненная задача больше не идёт второй раз из-за перезапуска пулера. Если соединений не было дольше секунды, итог не
  записывался, и pg-boss объявлял удавшуюся задачу проваленной. Теперь запись итога повторяется до минуты.
- `/jobs`: о проваленной задаче — одно событие и тогда, когда базы не было в момент неудачи: раньше к «попытки исчерпаны» прибавлялось
  «задача потеряна». Событие шлёт теперь очередь `<имя шины>.lost`, в пределах 15 секунд. Отпечатки прежние, новых issue не будет. Поле
  `issues` у задачи с негодным телом стало текстом в `reason`, а в `pgboss.job.output` вместо `reason` лежат `event` и `error`.
  **Показываете причину провала из `output` — читайте `error`, а `reason` оставьте для прежних задач.** Поправьте и тест, который ждёт
  `{ reason }` или событие сразу после последней попытки.
- `/jobs`: причина отказа с нулевым знаком или эмодзи на границе обрезки больше не мешает записать итог.
- Sentry: тело ответа внешнего API не уходит в событие и тогда, когда его передали в `new HTTPError({ cause, data })`.
- `/postgres`: `isTransientPgError` узнаёт гибель узла и сбой DNS — `EHOSTUNREACH`, `ENETUNREACH`, `ETIMEDOUT`, `ENOTFOUND`, `EAI_AGAIN`.
- `/storage`: `publicUrl` кодирует в ключе `#`, `?`, `%` и `\`: адрес обрывался на них и вёл на другой файл. Адреса остальных ключей прежние.
  Тесты, которые собирают враждебный адрес (`%2F..%2F`) через `publicUrl`, теперь проверяют безобидный: собирайте его строкой.
- `/storage/assets`: `sweep` не удаляет чанк, который обновили посреди прохода.
- Тестовый стенд пересобирает проект и после правки самого пакета в `node_modules`, и после правки `layers/`.
- Гард `oldChunks` не требует определённого адреса: хватает правила на порт 443 для любой частной сети, для всего интернета без исключённых
  частных сетей или без адресата.

## 1.3.0

- `stack.deployGuard`: экран загрузки. **Проект без своего `app/spa-loading-template.html` теперь показывает его вместо пустой страницы**, пока
  приложение не смонтировано: сразу фон, через 0,6 с точки, через 8 с «Загрузка идёт дольше обычного. Подождите или обновите страницу.».
  Цвета и шрифт — из `stack.deployGuard.theme`, без него — нейтральные. Оставить страницу пустой — `spaLoadingTemplate: false` в
  `nuxt.config.ts`. Свой шаблон, в том числе из слоя, пакет не трогает: чтобы перейти на общий экран, удалите файл. Оставляете свой — добавьте
  в него `<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>`: без него Safari держит страницу
  пустой, пока едут веб-шрифты или само приложение. Без `position:absolute` холст занял бы 300×150 и сдвинул экран.
- `app:load-timeout` (в Sentry — «Приложение не загрузилось за 45 с») больше не приходит, пока `waitForSession` ждёт сессию. Раньше при сбое
  базы такой отчёт слала каждая вкладка, открытая в это время. О странице, которая зависла после ответа о сессии, отчёт приходит, как и
  прежде; срок ей считается с конца ожидания.
- `/access/client`: `waitForSession` ждёт не дольше двух минут, даже если сервер принял запрос и молчит: потом экран 503, а страница, открытая
  всем, просто открывается. Раньше срок проверялся только по ответу, и без него вкладка ждала бы вечно.
- `/test/sentry`: `reachesSentry(error, errorReportFilter)` — дойдёт ли ошибка ручки до Sentry с фильтром проекта. Раньше юниту приходилось
  брать внутренний файл пакета.
- Сверен с Nitro 3.0.261221-rc: вход пресета `bun` в нём тот же, поэтому поднять Nitro можно и на 1.2.0.

## 1.2.0

- `/jobs`: потерянная задача больше не исчезает молча. Обработчик не уложился в `expireInSeconds`, под убит, остановка не дождалась —
  теперь это событие «задача потеряна». Копии проваленных задач собирает новая очередь `<имя шины>.lost`, читает её сам пакет. Задачи,
  поставленные до обновления, в неё не попадают, а после отката на прежнюю версию непрочитанные копии доживают свой срок хранения; ни
  то ни другое не мешает.
- `/jobs`: у каждой очереди свой issue в Sentry. Раньше сбои всех очередей собирались в один, и пока он открыт, о второй сломанной
  очереди никто не узнавал. Прежний общий issue новых событий не получит, его можно закрыть.
- `/jobs`: `createJobs({ consumes })` — для процесса, который задачи только отправляет. Раньше такой под не становился Ready. Настройки
  очередей он не трогает, заводит только недостающие.
- `/jobs`: `heartbeatSeconds` у очереди, 180 с в `SCHEDULE_TICK` и `ASSETS_ROTATION`: тик убитого пода больше не держит очередь до конца
  бюджета. Срок с запасом: обрыв сети до двух минут живой тик переживает, и второй рядом с ним не начинается. Очередь из
  `SCHEDULE_TICK` с `expireInSeconds` не больше 180 теперь отвергает `defineQueues`: добавьте ей `heartbeatSeconds: undefined`.
- `/jobs`: у запросов шины появился срок, 60 с. Раньше сеть, умершая без FIN и RST, останавливала опрос, расписания и запись итогов
  минут на шестнадцать без единой ошибки; теперь соединения открываются заново. Выключение и на такой сети укладывается в свой срок.
- `/jobs`: `send` будит воркер этой очереди в своём процессе, и задача не ждёт следующего опроса.
- `/jobs`: задача, поставленная после SIGTERM, больше не теряется. `jobs.stop` теперь закрывает только приём, а `send` работает, пока не
  позовут `jobs.close`: обработчики и запросы, которых ждёт выключение, ещё ставят задачи, а раньше получали «шина задач остановлена».
  Добавьте в `defineGracefulShutdown` первым шагом `close`:
  `{ name: 'соединения шины', close: jobs.close, timeoutMs: 5_000 }`. На эти 5 секунд вырастет `budgetMs`, и гард выключения может попросить
  поднять `terminationGracePeriodSeconds`. Без шага ничего не теряется и не виснет: соединения закроет выход процесса.
- `/postgres`: `isTransientPgError` больше не принимает за обрыв слова пользователя — в тексте запроса и в ответе сервера, который
  их цитирует.
- `/better-auth`: отказ в выключенном способе входа, негодный возврат от провайдера и переход с чужого сайта — info, а не error. Раньше любой
  сканер, обошедший ручки Better Auth, заводил в Sentry по issue на каждую.
- `/test/access`: запись `/**` в `guestAccess` открывает только ловушку `[...path].ts`, если такая есть в сборке, — раньше ещё и всех её
  соседей. Ручке рядом с ловушкой, которая гостю отвечает не 401, теперь нужна своя запись. И саму ловушку обход проверяет всегда: раньше на
  её адрес отвечала `[id].ts` из той же папки, и незакрытая ловушка сходила за закрытую.
- `/access`: `unavailableKind(status, body)` — чей это 503, приложения или шлюза; для XMLHttpRequest и своих повторов. Тип
  `UnavailableKind` — тоже здесь, а не в `/access/client`.
- `/storage/assets`: `mark` в каталоге без чанков падает, как и `publish`. Раньше отвечал «обновлено 0», и через месяц `sweep` удалил бы
  чанки живой сборки.
- `/postgres` отдаёт `createTransientGate`, `/logger` — `createLogThrottle`.
- Гард `serverModules` держит слои: платформа (`shared/` и `server/` вне модулей) не импортирует ни модули, ни то, что стоит над ними, а
  модули — тех, кто их собирает. Раньше цикл через `server/utils` не видел никто. После обновления назовите файлы, которые берут модули не из
  маршрута, плагина, middleware или задачи Nitro: `above: { 'server/utils/auth.ts': 'причина' }`. Гард краснеет и после этого — импорт
  и правда ведёт вверх: опустите общее в `server/utils` или `shared`, а до тех пор назовите файл в `except`.
- Гард `oldChunks`: у пода со своей `networkPolicy` должен быть путь к Spaces внутри сети DigitalOcean, по частному адресу. Без него чанк
  прошлой сборки отвечал 502 через пять секунд, и видно это было только на проде.
- `stack.deployGuard.theme.font` — шрифт приложения на экранах «Страница не загрузилась» и «Браузер устарел».
- Гарды больше не падают на `import` из `package.json`.
- Гард `serverModules`: входы из `entries` теперь такие же узкие, как `index.ts`, — только `export { … } from './…'`. И за собой они не
  тянут, кроме прежнего, `@better-auth/*`, `@nuxt/*`, `nitropack` и виртуальные модули `#…`.
- Sentry и журнал: токен бота Telegram, строка запуска Mini App (`tgWebAppData`), подпись `initData` и Telegram Login и query запросов наружу
  больше не попадают ни в события, ни в строки серверного `createLogger`. Фрагмент адреса страницы браузер не отправляет вовсе.

## 1.1.0

- Права и сессия: `/access`, `/access/server`, `/access/client`, `/test/access` и настройка `stack.access`. Заменяют `nuxt-authorization`.
- `/better-auth`: `rethrowSessionReadFailure` — сбой базы в `customSession` отвечает 503, а не пустым 500.
- Sentry: в браузере намеренный 4xx из `createError` и отказы API о сессии больше не уходят сами, только через логгер; на сервере — 503
  `SESSION_UNAVAILABLE`. Туннель узнаёт пользователя из сессии сам.
- `ignoreNetworkErrors` глушит и обрыв сети через `$fetch` («<no response> Failed to fetch»). Истёкший срок и отмена остаются событиями.
- `stack.deployGuard.oldChunksFrom` — для проектов без CDN: файлы прошлых сборок, которых нет в образе, сервер отдаёт из публичного бакета,
  куда выкатка публикует чанки. Вкладка, открытая до выкатки, работает дальше без перезагрузки.
- Гард `oldChunks`: у проекта есть либо CDN, либо `oldChunksFrom` с публикацией в тот же бакет. Проект без того и другого после обновления
  покраснеет: задайте `oldChunksFrom` или `oldChunks: { skip: 'причина' }`.
- `laneContract: { telegram: { NUXT_TELEGRAM_TOKEN: 'причина' } }` — токен бота оставлен дорожке намеренно.

## 1.0.0

Первый выпуск. Заменяет `@mttzzz/nuxt-sentry`, `@mttzzz/nuxt-stale-deploy-guard`, `@mttzzz/nuxt-mailer` и `@mttzzz/nuxt-claude-infra`.
