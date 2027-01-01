# Factory settings, headers, linter and new guards

## Factory settings

What a project does not need to write in `nuxt.config.ts`: the module sets it itself. The project's own value takes precedence, and there is no off switch: none is needed.

| Setting                            | Set to                         | Project's own value                                                        |
| ---------------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| Nitro preset                       | `bun`                          | `nitro.preset`, `NITRO_PRESET`, `--preset`, `nitro.config.ts`              |
| `nitro.imports.autoImport`         | `false`                        | `nitro.imports.autoImport` or `nitro.imports: false`                       |
| `nitro.ignore`                     | `modules/**`                   | appended to your list                                                      |
| `nitro.builtinModules`             | `bun`                          | appended to your list                                                      |
| `nitro.compressPublicAssets`       | `{ brotli: true, gzip: true }` | in `nuxt.config.ts`: any, including `false`; `nitro.config.ts` is not read |
| `icon.clientBundle.scan`           | scans `.ts` too                | your own `scan` replaces the factory one entirely                          |
| `experimental.layoutChunk`         | `false`                        | `experimental.layoutChunk`                                                 |
| export names in browser chunks     | full                           | `vite.build.rolldownOptions.output.minifyInternalExports`                  |
| names of components and directives | type-checked                   | `typescript.tsConfig.vueCompilerOptions`                                   |

- `layoutChunk: false` concerns a project with one file in `app/layouts`: Nuxt no longer merges everything the layout imports into one file, and
  the login page does not download the menu. It needs less code before first paint; there are more files, and the total with background prefetch comes out 1–10 %
  larger. Your own `manualChunks` or `codeSplitting` silently disables the setting.
  The order of styles changes too: styles of layout parts placed after `<slot />` now come before the page styles. If they are not `scoped` and compete for the same
  element with equal specificity, the winner will change: compare the look.
- **Page code for visible links** is fetched by Nuxt in advance, and the module (`stack.deployGuard`) delays this until three seconds after the first screen: the menu
  is shown along with it and would download the code of all its sections while the data of the page itself is still on its way. A click waits for nothing. Which links need this
  is still decided by Nuxt's `prefetchOn`.
- **Export names in chunks** are full. Short ones (`t`, `n`, `r`), when one page is edited, shift for everyone who imports from the same file: editing
  three pages of an app renamed 107 files out of 134, and with full names four, the pages themselves and the entry file. Over twelve ordinary releases
  in a row a tab downloads 15 % less. The price is the first opening: on ten apps it comes out 0.5–3 % more before first paint
  (1–18 KB brotli), and 1–4 KB more for the login page. If your visitors mostly come just once, bring back the short ones:

  ```ts
  // nuxt.config.ts
  export default defineNuxtConfig({
    vite: { build: { rolldownOptions: { output: { minifyInternalExports: true } } } },
  })
  ```

- **An unknown component or directive in a template** is an error in `typecheck:vue` and in the editor: `checkUnknownComponents`, `checkUnknownDirectives`. In production Vue renders `<UButon>` and a deleted modal
  as an empty tag and stays silent. Declare a component registered by a plugin in `GlobalComponents`, and a directive in `GlobalDirectives`. The check does not see a typo in
  a prop or an event: `checkUnknownProps` complains about correct code too: about wrappers with `$attrs` and about a generic component under
  `Lazy…`, `<LazyUCalendar>` and `<LazyUTable>`.
- `autoImport: false` turns off only the automatic insertion of names: `server/utils` stays in `#imports`.
- Your own server entry (`stack.server`) works only with the `bun` preset; another preset is a build error.
- If the gateway compresses static files and the chunks are not served from a CDN, set `compressPublicAssets: false`: the build will be faster. With a CDN do not set it: the compressed
  copies from the build go to the bucket.
- **Nuxt UI:** the `UTooltip` tooltip is no wider than 256 pixels and wraps lines. The factory classes here and below are in the Nuxt UI themes themselves: yours from
  `app.config.ts` are combined with them, and in a conflict yours takes precedence. To remove a factory one, use the opposite class (`pb-0`).
- **Select list** (`USelect`, `USelectMenu`, `UInputMenu`) grows to the longest label, but no wider than the screen and 48rem; what does not fit
  wraps.
- **A `UPopover` higher than the window** ends where the window does and scrolls: a month with buttons under it on a phone held sideways.
  A list in it that scrolls by itself (`overflow-y-auto` or `overflow-auto` on the content's child, or inside a `flex-col` child, as in
  `UCommandPalette`) shrinks instead, and there is one scroll bar. Under a heading in a plain `div` it keeps its height, and the popover
  scrolls beside it: make that `div` `flex flex-col`. The scroll box cuts the focus ring of an element that touches the popover's edge (give
  the content padding) and, with `relative` on the content, the popover's arrow.
- **Green, yellow and red of a state** (`success`, `warning`, `error`) are darker on a light page: shades 800, 800 and 700 instead of 500, which could not be read.
  Your own `--ui-warning` and the like, written outside `@layer`, win.
- **Scrollbars** are thin, in the color of muted text, on everything that scrolls, and take no room. Where the system draws them over the
  content (macOS with a trackpad, iOS, Android) they are its own. Where it draws classic ones (Windows, a Mac with a mouse), Chromium and
  Safari get theirs hidden and one thumb per axis over the container under the pointer or being scrolled, gone a second later. It is dragged
  with the mouse; a press beside it reaches the content there. Firefox keeps the thin native ones.
  - One place: `[scrollbar-width:none]` hides its bar, `[scrollbar-width:thin]` keeps the native one, which takes room. A textarea gets the
    thumb even with `none`. A box of your own with `resize` needs `thin`: its corner is as large as the native bar.
  - A native `<dialog>` and a popover keep the thin native bars: they lie above the thumbs.
  - The whole project: `stack: { scrollbar: false }` leaves the thin native bars.
- **A dashboard remembers** a collapsed sidebar and the width of a panel after the browser is closed: `UDashboardGroup` keeps them in `localStorage`
  instead of a session cookie. Your `storage` prop or `ui.dashboardGroup.defaultVariants.storage` wins.
- **A collapsed `UNavigationMenu`** has tooltips, names for a screen reader and groups that open by a press, [details](interface.md#the-top-of-the-sidebar-and-the-theme).
- **A bare icon says what it does** in a tooltip, under the mouse and under the keyboard, [details](interface.md#a-bare-icon-says-what-it-does). Turned off by
  `stack: { hints: false }`.
- **No address bubble over the portal:** the browser writes the address of the link under the mouse over the lower corner, where the menu is. While the mouse rests on a link
  of the portal itself, the link has no `href`; a press and any key bring it back first, so a new tab, the context menu, dragging and Enter are as always. A link to another
  site keeps its bubble. In a browser test read `href` before the mouse comes, or find the link by its role and name.
- **Phone:** the Nuxt UI shell, modals and notifications do not go under the keyboard or the notch; held sideways it has lower headers and
  windows, and a finger gets 40 px to press, [details](interface.md#phone-and-tablet).
- **Mouse wheel** does not change the number in a focused field, `UInputNumber` and `<input type="number">`: the page scrolls.
- **Home, End, PageUp and PageDown in `UInputNumber`** move the caret instead of setting `min`, `max` and ±10.
- **The dot in `UInputNumber`** works in place of the comma. In an integer field both reject the fractional part, and the field appends the digits that follow: `2.5` becomes 25. If a fraction is possible there, allow it in `format-options`.
- If you set your own `icon.clientBundle.scan`, add `.ts` to `globInclude` yourself. Without `@nuxt/icon` the setting has no effect and does not force you to install it.

## Security headers

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  stack: {
    // default is ["'self'"]; an app embedded in someone else's page names that page's address, one embedded nowhere uses ["'none'"]
    headers: { frameAncestors: ["'self'", 'https://client.example.com'] },
  },
})
```

| Header                      | Value                                                                            |
| --------------------------- | -------------------------------------------------------------------------------- |
| `X-Content-Type-Options`    | `nosniff`                                                                        |
| `Referrer-Policy`           | `strict-origin-when-cross-origin`                                                |
| `Strict-Transport-Security` | `max-age=63072000`, without `includeSubDomains` and `preload`; not in `nuxt dev` |
| `Content-Security-Policy`   | `frame-ancestors …` per the list                                                 |
| `X-Frame-Options`           | `SAMEORIGIN` or `DENY`, while the list has only `'self'` or `'none'`             |
| `Accept-CH`                 | `Sec-CH-UA-Platform-Version`, on HTML only; no `Critical-CH`                     |
| `X-Powered-By: Nuxt`        | removed                                                                          |

- **An app in a frame (Mini App, widget) without its own `frameAncestors` will show a blank window.**
- Only what is absent from the finished response is set: the project's `routeRules`, endpoint, middleware and plugin take precedence.
- Your own `Content-Security-Policy` with `frame-ancestors` stays as is. Without it the package adds a second policy with only
  `frame-ancestors`: the browser enforces both.
- With your own `X-Frame-Options`, `frame-ancestors` will not be added: the browser would prefer it over yours.
- Nuxt returns JSON errors with stricter values (`no-referrer`, `frame-ancestors 'none'`, `DENY`), and this stays.
- Works with `stack.server: false` too: this is a Nitro plugin. Your own entry gets the headers if it responds through `useNitroApp().fetch`.
- Files served by a CDN or a bucket do not get these headers.
- The browser reads HSTS only over https. A test stand with https will make it remember HSTS for its name.
- `stack: { headers: false }` means no headers.

## Search engines — `stack.search`

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  stack: { search: false },
})
```

| Value        | Who it suits                | What it does                                                                       |
| ------------ | --------------------------- | ---------------------------------------------------------------------------------- |
| `false`      | a portal behind a login     | `X-Robots-Tag: noindex, nofollow` on every response and the package's `robots.txt` |
| `['/about']` | a portal with a public page | the same, except for the named pages: exact path, without nested ones              |
| `true`       | a site that should be found | nothing: `robots.txt` and the sitemap are yours                                    |

- **The project must answer.** There is no default: a silent ban would remove a storefront from search, and this would be noticed weeks later. Without an answer the package
  closes nothing, and the `search` guard turns red.
- **`Disallow: /` does not replace the ban but cancels it.** A search engine will not open a page closed in `robots.txt`, will not see `noindex`, and will show its address from
  someone else's link. So the package's `robots.txt` lets search engines in and shuts out the other crawlers. Your own `public/robots.txt` with search closed is
  a build error: delete it.
- An endpoint's or `routeRules`' own `X-Robots-Tag` takes precedence. `robots` meta tags are no longer needed.
- Files served by a CDN or a bucket do not get the header: they need their own `robots.txt` in the root. Do not put it there if the files are fetched by link by
  a service that obeys it.

## Lint, format and types

The commands and the shared linter and format config are in [checks.md](checks.md).

## Guards: what was added

```ts
stackGuards({
  mutationFrames: {
    call: ['emitUpsert', 'emitDelete', 'publish*'],
    wrappers: ['createReorderEndpoint'],
    except: { 'server/api/profile/avatar.post.ts': 'аватар видит только сам человек' },
  },
})
```

| Guard             | Goes red when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Data                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `mutationFrames`  | a `post`/`put`/`patch`/`delete` endpoint or a plugin has no frame; a frame is inside a transaction                                                                                                                                                                                                                                                                                                                                                                                                              | silent without configuration           |
| `iconNames`       | the name is not in the set; an icon from `app/`, `shared/` does not ship with the build                                                                                                                                                                                                                                                                                                                                                                                                                         | `@iconify-json/*` sets and custom ones |
| `emailCase`       | in a table with `email` and `emailVerified`, email uniqueness is case-sensitive                                                                                                                                                                                                                                                                                                                                                                                                                                 | drizzle tables in `server/`            |
| `devSignIn`       | a `dev-login`, `dev/login`, `dev-sign-in`, `dev-otp` endpoint is open; prod sets `NUXT_TEST_MODE`                                                                                                                                                                                                                                                                                                                                                                                                               | such endpoints                         |
| `authLog`         | `betterAuth` has `logger.level` set: every refused sign-in goes to Sentry as an error                                                                                                                                                                                                                                                                                                                                                                                                                           | `betterAuth(` in `server/`             |
| `laneReset`       | `lanes/db-reset.sql` lacks the reference pg-boss blocks                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `pg-boss` and `lanes/lane.toml`        |
| `lockedCommits`   | `bun.lock` that does not hold what `package.json` asks for, and a commit changed in it by hand: the archive stays the former one, and Bun installs the old code without a word                                                                                                                                                                                                                                                                                                                                  | `bun.lock`                             |
| `liveQueries`     | a `queryFn` in `app/`, `layers/`, `shared/` has no [`meta.live`](realtime.md#queries-name-their-tables) beside it, names a table that is not watched or a topic nobody tells, names `days` of a table whose `watch` has none, or polls (`refetchInterval`) beside `live`: an answer that changes by the clock has `until`; a `meta` over spread options takes the `live` of those away; the same of the `live` of a `useList` or `useInfiniteRows`, but not of a wrapper that spreads its own options into them | `stack.realtime`                       |
| `liveReads`       | an endpoint shares its runs ([`defineLiveRead`](realtime.md#one-run-for-all-who-wait-defineliveread)) and `defineSessionPlugin` has no `readMany`: each reader who waits costs a reading of a session; a table of its `pushedOn` is not watched in `defineTables`: nothing is pushed                                                                                                                                                                                                                            | `defineLiveRead` in `server/`          |
| `liveTables`      | a drizzle table is neither watched in [`defineTables`](realtime.md#3-the-list-of-tables) nor named there with a reason; a name there is not that of a table; `stack.realtime` is on and there is no list; a `*_synced_at`, `*_checked_at`, `*_seen_at` of a watched table that is neither noise nor in `shown`; a watched table emptied and filled again in one run of a function, not a difference of the gone and the new ([bulk writes](realtime.md#bulk-writes))                                            | drizzle tables in `server/`            |
| `manifestReload`  | the `app:manifest:update` handler reloads on its own: `reloadNuxtApp`, `location.reload`                                                                                                                                                                                                                                                                                                                                                                                                                        | `app/`                                 |
| `messages`        | with `@nuxtjs/i18n`: a key is missing in one of the languages; a key written in the code is in no message file                                                                                                                                                                                                                                                                                                                                                                                                  | `i18n/locales/*.json`                  |
| `readNotice`      | a shell without `UDashboardNavbar` was not given the [read failure strip](errors.md#strip-about-a-failed-read)                                                                                                                                                                                                                                                                                                                                                                                                  | `createQueryClient` in `app/`          |
| `search`          | the project has not said [whether search engines can see it](#search-engines--stacksearch)                                                                                                                                                                                                                                                                                                                                                                                                                      | `stack.search`                         |
| `playwright`      | Playwright is not the same version as the package's: Chromium depends on it                                                                                                                                                                                                                                                                                                                                                                                                                                     | `package.json`, own packages           |
| `formatConfig`    | the format has diverged from the shared one                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `.oxfmtrc.json`                        |
| `browserTooltips` | `title` on an HTML tag, `UButton`, `UIcon` and the like shows the browser's own tooltip: `UTooltip` instead                                                                                                                                                                                                                                                                                                                                                                                                     | templates in `app/`                    |
| `themeSwitch`     | another switch of the theme: `UColorModeButton`, a search palette with it, an assignment to `preference`                                                                                                                                                                                                                                                                                                                                                                                                        | `app/`, `layers/`                      |
| `controlNames`    | an icon button, an image link, a field or a dialog has no name; on a phone the name is hidden along with the label                                                                                                                                                                                                                                                                                                                                                                                              | templates in `app/`                    |
| `keyboardClicks`  | `@click` on `div`, `UBadge`, `UIcon`, a menu that opens on hover: cannot be pressed from the keyboard                                                                                                                                                                                                                                                                                                                                                                                                           | templates in `app/`                    |
| `formWords`       | a `UForm` with a schema and without `novalidate`, while the browser validates a field inside                                                                                                                                                                                                                                                                                                                                                                                                                    | templates in `app/`                    |
| `rejectedFiles`   | a `UFileUpload` with `accept` has no `@reject`: a dropped file of the wrong type vanishes silently                                                                                                                                                                                                                                                                                                                                                                                                              | templates in `app/`                    |
| `listSearch`      | `v-model.lazy` on a list's search (`list.search.value`) in any field but [`SearchField`](interface.md#the-search-field): the answer erases typing                                                                                                                                                                                                                                                                                                                                                               | templates in `app/`                    |
| `errorPage`       | there is no `app/error.vue`, or it shows the English text of the error itself                                                                                                                                                                                                                                                                                                                                                                                                                                   | `app/error.vue`                        |
| `pageWeight`      | a chart or a calendar, a table and the editor of a closed dialog ship together with the page                                                                                                                                                                                                                                                                                                                                                                                                                    | pages, layouts                         |
| `apiRoutes`       | an `/api/…` address in browser code leads to no endpoint, or the endpoint has a different method                                                                                                                                                                                                                                                                                                                                                                                                                | `app/`, `shared/`, `server/api`        |
| `idleRoutes`      | nobody calls an `/api` endpoint: neither the tab, nor the server, nor a script or a setting                                                                                                                                                                                                                                                                                                                                                                                                                     | `server/api`, all the code             |
| `fetchDeadline`   | a request from the server has no `signal`; any `$fetch` has `timeout`: it does not cut off a hung body                                                                                                                                                                                                                                                                                                                                                                                                          | `app/`, `shared/`, `server/`           |
| `migrations`      | the drizzle schema changed without a migration; migration branches are not merged                                                                                                                                                                                                                                                                                                                                                                                                                               | `drizzle.config.ts`                    |

- `mutationFrames` looks at the endpoint itself, the module behind its re-export and the factory in `export default make(…)`; for a frame from a service deeper down, add an `except`
  with a reason or put the service's name in `call`.
- `iconNames` sees only names written as a string (`i-lucide-x`, `lucide:x`): names assembled from a variable are not checked.
- **`laneReset`: add the blocks from `src/test/guards/lane-reset.sql` to your own, do not put them in place of your own.** If you replace the file with the reference one, your
  blocks are lost: rows from which jobs are queued again, and addresses with keys of external systems that arrived with the copy of prod. Copy the reference blocks as they are:
  the comparison ignores comments, whitespace and case outside strings.
- `laneContract` looks for Telegram bot tokens (`NUXT_TELEGRAM_…TOKEN`) in `.env.test`, the `runtimeConfig` keys and the `server/` code: each one
  must be blanked with an empty string in the lane's `[env]` or named in `laneContract.telegram` with a reason.
- `devSignIn` recognizes a refusal by an `if` with `!import.meta.dev`, `!…testMode`, `!(import.meta.dev || …testMode)` or `NODE_ENV === 'production'`,
  and follows calls two steps deep.
- `emailCase` counts only uniqueness of a single column over the whole table: ``.on(sql`lower(${t.email})`)`` or `.on(lower(t.email))`, without
  `.where(…)` and neighboring columns. For uniqueness among non-deleted rows, add a `skip` with a reason.
- A reload in a notification's `onClick` is allowed: a person does the reload.
- `themeSwitch` points at `UColorModeButton`, `UColorModeSelect`, `UColorModeSwitch`, at `UDashboardSearch` and `UContentSearch` without
  `:color-mode="false"`, and at an assignment to `preference` of `colorMode`, `$colorMode`, `useColorMode()` or a name taken from it. The theme is
  switched by [`/sidebar/top` or `/sidebar/theme-button`](interface.md#the-top-of-the-sidebar-and-the-theme); `UColorModeImage` and reading the theme are
  fine. A project without `@nuxt/ui` is skipped. A theme that follows a host app belongs in `except`.

### Adopt without fixing everything at once

The guards that point at places — `browserTooltips`, `themeSwitch`, `controlNames`, `keyboardClicks`, `formWords`, `rejectedFiles`, `listSearch`, `pageWeight`, `apiRoutes`, `idleRoutes`, `fetchDeadline` — take the number
of known places:

```ts
stackGuards({
  controlNames: { known: 40 },
  fetchDeadline: { except: { 'server/modules/files/relay.ts': 'срок задаёт хранилище' } },
})
```

- `known` is how many such places there are today; the guard itself will name the number. If there are more, the test is red and lists them all; if fewer, it asks you to lower the number.
- `except`: files where it is meant to be so, with the reason. A key that ends with `/` is a whole directory. They are not counted, and the guard asks to
  remove an exception that is no longer needed.
- `controlNames`: a name is an `aria-label` or words inside; for a field it is the `UFormField` caption or a `label`. A `UTooltip` hint does not become the name, and
  on a phone it is not there.
- `pageWeight` names the place to fix, not the page: `<LazyUCalendar>` in one date field takes the weight off everyone who calls it. A chart under `Lazy…`
  shifts what is below it, so give the block a constant height. Do not start its code early "together with the data": it competes with the
  data. A home page with charts on a slow phone, numbers seen: 2.53 s with the charts in the page, 2.00 s with `Lazy…`, 2.20 s with an early start.
- `apiRoutes` does not see endpoints registered by a module or in `nuxt.config.ts`, or addresses that are not assembled starting from `/api/`.
- `idleRoutes` looks for addresses in `app`, `shared`, `layers`, `server`, `services`, `packages`, `scripts` and the settings of delivery. Tests do not count:
  they outlive the page too. A client that hides `/api` in its base address (`openapi-fetch`) is invisible, so name its directory in `except`.
  **Before you delete an endpoint, look for its callers in two places:** the gateway log, and the neighbours. A neighbour in the cluster calls it by the name
  of the service, past the gateway, and the log knows nothing of it.
- `fetchDeadline`: on the server `signal: AbortSignal.timeout(10_000)`, in the browser `timeoutSignal(10_000)` from `/errors`.
  **`timeout` in `$fetch` is not a deadline:** ofetch 1.5 clears it as soon as the headers arrive, and a hung body keeps waiting; next to a `signal` it does not set it
  at all. Give each request its own signal, do not put one in `$fetch.create`: there an expired deadline would cut off all the following requests too. With `retry` there is one signal for all attempts.
  For a file that streams through the server, a deadline would cut off a long upload or download: give it `signal: event.req.signal`, and the request will close together with the tab.
  The guard skips options taken from a variable (`fetch(url, init)`).
- `migrations` compares the schema with the snapshot of the last migration, without a database. A migration is created with `bun run db:generate`, and its SQL may be edited;
  `--custom` is only for data: it takes the snapshot from the previous migration. If migrations were written by hand and there are no snapshots, create one:

  ```sh
  rm -f drizzle/*/snapshot.json                 # only drizzle-kit reads them
  bun run db:generate --name baseline           # snapshot of the whole schema
  psql "$EMPTY_DATABASE_URL" -f drizzle/*_baseline/migration.sql
  diff <(pg_dump -sOx "$PROD_COPY_URL") <(pg_dump -sOx "$EMPTY_DATABASE_URL")
  echo '-- schema snapshot, the tables already exist' > drizzle/*_baseline/migration.sql
  ```

  Do not skip the two lines in the middle: a baseline over a schema that has drifted from the real tables hides the difference for good. Names of constraints
  may differ; a column or an index that differs needs a migration of its own.
