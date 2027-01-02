# @mttzzz/nuxt-stack

The shared stack of projects on Nuxt 4, Nitro 3 and Bun: errors in Sentry, tabs that survive a rollout, the server and its shutdown, permissions and
session, sign-in by code, request errors, lists and tables, live connection, retrying a write without duplicates, pg-boss jobs, migrations, S3 storage,
mail, Telegram, test stand and guards.

The package is for an SPA (`ssr: false`) that runs in Kubernetes on Bun, connects to Postgres through PgBouncer in `transaction` mode and
is rolled out with a Helm chart. Each part came out of a real failure; the reason is written next to the code.

## Installation

```sh
bun add github:mttzzz/nuxt-stack#v3.41.0
```

The package is TypeScript sources without a build: the project itself compiles them. It needs Bun ≥ 1.5, Nuxt ≥ 4.7.1 and `nitro` 3 in `dependencies`.

Required companions: `@sentry/bun`, `@sentry/core`, `@sentry/vite-plugin` and `srvx`.
The rest are only for what you connect:

| Subpath                                                                                                      | Also needed                               |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `/jobs`, `/jobs/migrate`                                                                                     | `pg-boss`, `zod`                          |
| `/migrate`, `/postgres`                                                                                      | `postgres`, `drizzle-orm`                 |
| `/redis`                                                                                                     | `ioredis`                                 |
| `/mail`                                                                                                      | `nodemailer`                              |
| `/better-auth`                                                                                               | `better-auth`, `drizzle-orm`              |
| `/sign-in/form`                                                                                              | `@nuxt/ui`                                |
| `/forms/dispute`                                                                                             | `@nuxt/ui`                                |
| `/keep/note`                                                                                                 | `@nuxt/ui`                                |
| `/tables/data-table`                                                                                         | `@nuxt/ui`                                |
| `/tables/filter-bar`                                                                                         | `@nuxt/ui`, `@internationalized/date`     |
| `/tables/sortable-header`                                                                                    | `@nuxt/ui`                                |
| `/search-field`                                                                                              | `@nuxt/ui`                                |
| `/sidebar/menu`, `/sidebar/top`, `/sidebar/person`, `/sidebar/theme-button`                                  | `@nuxt/ui`                                |
| `/avatars/person`, `/avatars/edit`                                                                           | `@nuxt/ui`                                |
| `/profile/board`                                                                                             | `@nuxt/ui`                                |
| `/test/stack`                                                                                                | `postgres`                                |
| `stack.server.websocket`                                                                                     | `crossws`                                 |
| `/live`                                                                                                      | `crossws`                                 |
| `/live/redis`                                                                                                | `crossws`, `ioredis`                      |
| `/lists`                                                                                                     | `drizzle-orm`, `zod`                      |
| `/sessions`, `/operations`                                                                                   | `drizzle-orm`                             |
| `/checks`, `/flows`, `/uploads`                                                                              | `drizzle-orm`                             |
| `/realtime`, `/realtime/read`, `/realtime/changes`, `/realtime/changes/migrate`, `/test/realtime`            | `drizzle-orm`                             |
| `/realtime/client`                                                                                           | `@tanstack/vue-query`, `centrifuge`       |
| `/avatars`, `/avatars/migrate`                                                                               | `drizzle-orm`                             |
| `/telegram/link`, `/telegram/link/migrate`                                                                   | `drizzle-orm`                             |
| `/telegram/client`                                                                                           | `@tanstack/vue-query`                     |
| `/voice/server`, `/voice/migrate`                                                                            | `drizzle-orm`, `zod`                      |
| `/voice/menu`, `/voice/feed`, `/voice/inbox`, `/voice/announcement`, `/voice/announcements`, `/voice/client` | `@nuxt/ui`, `@tanstack/vue-query`         |
| `/query`                                                                                                     | `@tanstack/vue-query`                     |
| `/query/notice`                                                                                              | `@tanstack/vue-query`, `@nuxt/ui`         |
| `/test/component`                                                                                            | `@happy-dom/global-registrator`           |
| `/test/e2e`                                                                                                  | `@playwright/test`, except for the budget |
| `/test/inspect`                                                                                              | `@playwright/test`, `axe-core` (contrast) |

## Configuration

```ts
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  stack: {
    sentry: { dsn: 'https://key@o1.ingest.sentry.io/1', org: 'my-org', project: 'my-app' },
  },
})
```

`stack.sentry` is required: settings or an explicit `false`. Permissions in the browser (`stack.access`) you turn on yourself, the rest works right away:

| Setting                | What is turned on                                                                                          | Turn off |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- | -------- |
| `stack.deployGuard`    | the tab survives a rollout                                                                                 | `false`  |
| `stack.server`         | own Bun entry                                                                                              | `false`  |
| `stack.requiredEnv`    | [what the server will not start without](docs/boot-check.md): not checked by default                       | —        |
| `stack.headers`        | [security headers](docs/defaults.md); an app inside a frame needs `frameAncestors`                         | `false`  |
| `stack.search`         | [whether search engines see the site](docs/defaults.md#search-engines--stacksearch): an answer is required | `true`   |
| `stack.version`        | [polling for a new build and the notice of it](docs/version.md)                                            | `false`  |
| `stack.unknownApi`     | [404 for an unknown `/api/**`](docs/version.md)                                                            | `false`  |
| `stack.mobile`         | [Nuxt UI shell and modals above the phone keyboard](docs/interface.md#phone-and-tablet)                    | `false`  |
| `stack.keep`           | [a reload brings back what was typed](docs/forms.md#a-reload-of-the-page)                                  | `false`  |
| `stack.hints`          | [a bare icon says what it does](docs/interface.md#a-bare-icon-says-what-it-does)                           | `false`  |
| `stack.keepFetchRetry` | [`$fetch` without retries](docs/errors.md)                                                                 | `true`   |

The factory defaults of `nuxt.config.ts` (the `bun` preset, server auto-import, compression, icons) are in [docs/defaults.md](docs/defaults.md); what the
project sets takes precedence. All fields are described in `src/sentry/types.ts`, `src/deploy-guard/types.ts`, `src/server/types.ts`
and `src/access/types.ts`.

## Site without JavaScript

The package also suits a page rendered by the server: own Bun entry, shutdown, headers, Sentry on the server, 404 for an unknown `/api/**`. The parts
that work in the tab have nothing to do there:

```ts
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  features: { noScripts: true, inlineStyles: true },
  stack: {
    sentry: { dsn: '…', org: 'my-org', project: 'my-site', client: false },
    deployGuard: false,
    version: false,
  },
})
```

With `client: false` there is neither the Sentry script in `<head>` nor `/api/sentry-tunnel`.

## Parts with their own description

| Subpath                                                                     | What is in it                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/errors`, `/errors/server`, `/query`                                       | [handling a request failure, server refusals, vue-query client, strip about a read failure](docs/errors.md)                                                                                                                              |
| with `@nuxtjs/i18n`                                                         | [a portal in several languages: how to start, refusals, letters, our words your way](docs/languages.md)                                                                                                                                  |
| `/forms`, `/forms/dispute`                                                  | [edit form that does not bring back the old value, and someone else's version under the field](docs/forms.md)                                                                                                                            |
| `/keep`, `/keep/note`                                                       | [what a person has typed or opened comes back after a reload of the page](docs/forms.md#a-reload-of-the-page)                                                                                                                            |
| `/version`                                                                  | [new version in the tab](docs/version.md)                                                                                                                                                                                                |
| `/sign-in`, `/sign-in/form`, `/mail/code-letter`                            | [sign-in by code: page, email, email limit](docs/sign-in.md)                                                                                                                                                                             |
| `stack.openPages`, `/test/open-pages`                                       | [sign-in and link-access pages arrive as ready HTML](docs/open-pages.md)                                                                                                                                                                 |
| `/better-auth`                                                              | [Better Auth endpoints open to the outside](docs/sign-in.md#what-responds-to-the-outside--portal)                                                                                                                                        |
| `/people`, `/test/people`                                                   | [who among people can change whom: the rule and its tests](docs/people.md)                                                                                                                                                               |
| `/test/access`                                                              | [permissions table: every role on every endpoint, own record and someone else's](docs/access.md)                                                                                                                                         |
| `/sessions`                                                                 | [device list, revocation, end of sessions](docs/sessions.md)                                                                                                                                                                             |
| `/lists`                                                                    | [infinite lists, filters and selects on the server](docs/lists.md)                                                                                                                                                                       |
| `/tables`, `/tables/data-table`                                             | [list table, filter panel; rows, address and filters separately](docs/tables.md)                                                                                                                                                         |
| `/search-field`                                                             | [a search field that is never narrower than its hint](docs/interface.md#the-search-field)                                                                                                                                                |
| `/sidebar/menu`, `/sidebar/top`, `/sidebar/person`, `/sidebar/theme-button` | [a sidebar: its menu, its top with the logo, theme and collapse, the person at the bottom; the one theme switch](docs/interface.md#the-top-of-the-sidebar-and-the-theme)                                                                 |
| `/money`, `/money/byn.css`                                                  | [amount in Belarusian rubles and the ruble currency symbol](docs/money.md)                                                                                                                                                               |
| `/live`, `/live/redis`                                                      | [live connection, bridge between pods](docs/live.md)                                                                                                                                                                                     |
| `/realtime/…`, `stack.realtime`                                             | [live data: a query on the screen is read again when a row it is made of changes](docs/realtime.md); [the gate and Centrifugo](docs/realtime-gate.md); [without the package](docs/realtime-bare.md); [metrics](docs/realtime-metrics.md) |
| `/test/realtime`                                                            | [`settled`: a test waits until its changes are told](docs/realtime.md#tests-and-nuxt-dev)                                                                                                                                                |
| `/operations`                                                               | [retrying a write without duplicates](docs/operations.md)                                                                                                                                                                                |
| `/checks`                                                                   | [nightly reconciliation: which rows must not be in the database](docs/data-checks.md)                                                                                                                                                    |
| `/flows`                                                                    | [heartbeat of exchanges with external services](docs/flows.md)                                                                                                                                                                           |
| `/uploads`, `/uploads/client`, `/uploads/rules`                             | [people's files straight to storage](docs/uploads.md)                                                                                                                                                                                    |
| `/avatars/…`, `stack.avatars`                                               | [pictures of people: the circle, two copies, initials](docs/avatars.md)                                                                                                                                                                  |
| `/voice/…`, `stack.voice`                                                   | [«Что нового» and the chat with the team: news from git, messages of people with answers](docs/voice.md)                                                                                                                                 |
| `/profile/…`, `stack.profile`                                               | [one page of a person, described in data](docs/profile.md)                                                                                                                                                                               |
| `/telegram`                                                                 | [sending to Telegram](docs/telegram.md)                                                                                                                                                                                                  |
| `/telegram/…`, `stack.telegram`                                             | [a person connects their own Telegram: the bot, the link, the row of the profile](docs/telegram.md#connecting-people--telegramlink)                                                                                                      |
| `/test/unit`, `/test/component`, `/test/e2e`                                | [test preloads and fixtures, first screen weight](docs/tests.md)                                                                                                                                                                         |
| `/test/bad-service`                                                         | [client against a service that stays silent, cuts off the response and sends the wrong thing](docs/tests.md#a-bad-service--testbad-service)                                                                                              |
| `/test/inspect`, `nuxt-stack inspect`                                       | [a robot inspects pages: at the end of every e2e and by crawling the portal](docs/inspect.md)                                                                                                                                            |
| `oxlint.json`, `oxlint.program.json`                                        | [lint, format and types for all projects](docs/checks.md)                                                                                                                                                                                |
| —                                                                           | [interface: what in Nuxt UI to replace your own with](docs/interface.md)                                                                                                                                                                 |

## Sentry

Errors only: no tracing, no replay, no Crons, and from the browser no Release Health. In dev and on `localhost` nothing is sent, the loggers write to the console.

- Server: the SDK starts before the application code. 5xx errors from handlers are sent with the original error, deliberate 4xx (`createError`) are not.
  An unhandled error from an external API with a 4xx status is a breakage, and it is sent. Your own filter is `errorReportFilter`. In a unit test
  it is checked by `reachesSentry(error, errorReportFilter)` from `/test/sentry`, together with the rules of the package itself.
- Browser: events go through `/api/sentry-tunnel`; the server fills in the user and IP from the session that `/access` reads, and without `/access` from
  `event.context.user`. A deliberate 4xx from `createError` and API refusals about the session are not sent by themselves, only through the logger; a 403 from the API and a 503 from the gateway are
  events. In `client.disabledRoutes`, list the pages whose environment cannot be fixed. Browser and framework noise is silenced by a built-in list, network
  failures by `ignoreNetworkErrors`.
- The browser has no SDK: the package has a reporter of its own, about 5 KB of compressed code in the page's first file and 2 KB in `<head>`, so nothing is lost before
  something else has loaded. It reports what nobody caught, rejected promises, errors of components with the component's name and
  [the place Vue names with a code](https://vuejs.org/error-reference/), lines of `console.warn` and `console.error`, and calls of the logger; with causes, arguments and up to a
  hundred breadcrumbs: the console, requests with their status, navigation, clicks and typing (the element, never the text).
- One fault is one event: the same one is told again after ten minutes. The same means the text, the causes, the nearest places in the code and the words of the logger, so a shared function
  that fails for two pages makes two events. A page sends a hundred events an hour at most: a loop cannot flood the store, and what breaks later is still told. If the store answers `429`,
  the tab is silent for as long as the store asks. What fails without a network goes when it is back. If the reporter itself fails on an error, an event with the text of that error
  goes all the same, and `extra.reporter` tells what has failed.
- Do not import `@sentry/*` in page code: that is 30 KB of compressed code more. The logger is what reports errors.
- An app that failed to start reports itself with the script from `<head>`, the same one all events of the tab leave through.
- In production a log entry is one line, a line break inside it is `\n`: fields and stack are found by the message text. Both the logger and any
  `console.*`, including third-party ones, write this way. In dev it is as the console prints.
- Secrets are cut out of events and of the production log, whoever writes them: the Telegram bot token (`bot<число>:…`), the Mini App launch string
  (`tgWebAppData`), the `initData` and Telegram Login signature, the query of outgoing requests in `fetch` and `$fetch` errors, keys in any URL, a password in a URL
  (`postgresql://user:пароль@…`), the values of the fields `token`, `password`, `secret`, `authorization`, `cookie`, `apiKey`, `otp` and compound ones
  (`accessToken`), the database row in a Postgres refusal (`Failing row contains (…)`, `Key (email)=(…)`) and the value it quotes
  (`invalid input syntax for type integer: "[Filtered]"`; the `detail` and `where` of such an error are cut whole). The browser does not send the URL fragment at all.
- A secret under a different name cannot be recognized: do not write it to the log.

```ts
import { createLogger } from '@mttzzz/nuxt-stack/logger' // in the browser: '@mttzzz/nuxt-stack/logger/client'

const logger = createLogger('orders')
logger.info('заказ принят', { id }) // a line and a breadcrumb for subsequent events
logger.error('заказ не сохранён', error) // a line and an issue
```

`createLogThrottle(мс)` from the same place lets an identical entry through once per window and counts the swallowed ones.

`defineSentryTask` (`/sentry/task`) is a Nitro task whose failure becomes an issue: the scheduler itself says nothing about it.

| Variable                      | What it does                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| `SENTRY_RELEASE`              | release name; at build time                                                                             |
| `SENTRY_DSN`                  | in the pod: the store all events go to instead of `stack.sentry.dsn` of the build                       |
| `SENTRY_AUTH_TOKEN`           | uploading source maps, of the browser and of the server; at build time, without it there are no maps    |
| `SENTRY_DEFERRED_UPLOAD_FILE` | the build does not wait for the upload of the maps; `.log`, `.pid` and `.exit` appear next to this file |
| `SENTRY_URL`                  | the store the maps go to, if it is not sentry.io; at build time                                         |
| `SENTRY_UPLOAD_TARGETS`       | more stores for the same maps; at build time                                                            |
| `SENTRY_DISABLED`             | `1`: server Sentry is off, the tunnel responds 204; `0`: on anywhere                                    |

**Server-side Sentry works only in a Kubernetes pod** and not where [tests are running](docs/boot-check.md): a production build started for a check would send its
crashes to the production project. A line in the log says that it is off. If the server lives outside the cluster, set `SENTRY_DISABLED=0`, but not for the sake of a check:
events will go to the real project.

**Another store.** Anything that speaks Sentry's envelope protocol will do. `SENTRY_DSN=http://<key>@errors.example.com:8080/1` in the pod and a restart send there the events of the server and,
through the tunnel, of the browser, also of the tabs that are open already; without the variable they go to the DSN of the build again. A value that is no DSN is
named in the log at the start, and the DSN of the build stays. The tunnel authorizes itself with the key of the pod's DSN and waits for the store five seconds at most.

**Source maps** are uploaded for the browser and for the server and are never in `.output`, also when the upload has failed: a store shows an error of a handler by the line of its source.
A separate process uploads them beside the build, the server's last, once the server is built; at its end the build waits for that process, five minutes at most, and prints what it has said. A
failure is a warning and never fails the build. With `SENTRY_DEFERRED_UPLOAD_FILE` nobody waits: a store may read a map only when an event ARRIVES, so there the rollout waits for `.exit`
before it replaces the pods. Errors that come earlier stay with places in the built files. On a large project the maps of the server add about a fifth to the time of the build, up to a fifth to its peak memory, and some megabytes to the upload.

The files of the browser carry nothing for the maps and are the same bytes with `SENTRY_AUTH_TOKEN` and without. The id of a map is made of the file's name, by the uploader and by the
tunnel alike, so events of tabs of an older build find their own maps. Therefore keep the hash of the content in the names of the files, as Nuxt does, and let the events through the tunnel.

**Several stores for the maps.** `SENTRY_UPLOAD_TARGETS=https://errors.example.com my-org ERRORS_TOKEN` (quotes belong to the shell, not to the value): the address, the organization and the NAME of the variable that holds
the token, more stores through a comma or on lines of their own. The project and the release are those of the first store, the one of `SENTRY_AUTH_TOKEN` and `SENTRY_URL`. All upload side by side,
each further one has a minute. One that refuses or is silent is named in the output («карты НЕ загружены»); `.exit` speaks of the first store alone. A store without releases will do:
a map is found by its debug id. The address is the public one the store knows itself by: the uploader refuses to follow a store to another host.

## The tab survives a rollout

A chunk went missing after a rollout or did not arrive from the CDN:

- before the app starts: one automatic retry, during which assets come from the app's own address, not from the CDN; if that did not help, a screen with a button. The screen also loads the
  page again by itself when the network is back or the tab is on the screen again: no more than once in 15 seconds, and only if the server answers (`?sdg-retry=back` in the log of requests).
  It is not reported a second time;
- in a running app: the tab reloads only if the chunk really no longer exists, and no more than three times in five minutes;
- the user clicked and the page code did not arrive: the tab opens the page with a full load. If there is no network or the server does not respond, the tab and everything typed stay in place,
  and on Nuxt UI «Страница не открылась» pops up with a «Повторить» button. Without Nuxt UI, tell the user yourself: the window event `app:page-unreachable`, retry with
  `event.detail.retry()`;
- page code that the browser was fetching in advance did not arrive: the tab and everything typed in it are intact, and a click will open the page of the new build;
- a browser without import maps (iOS below 16.4) sees an explanation instead of a blank page;
- the app did not come up within 45 seconds: a report to Sentry; waiting for the session (`waitForSession`) does not count toward this limit.

Until the app is mounted, a loading screen is shown instead of a blank page: the background immediately, dots after 0.6 s, after 8 s the text «Загрузка идёт дольше
обычного» with a reload link. It is visible as soon as the app's CSS has arrived, or after two seconds without it; the app itself still waits for its CSS. Your own screen takes precedence: `app/spa-loading-template.html` in the project
or in a layer, or `spaLoadingTemplate` in `nuxt.config.ts`; it is not shown before the CSS has arrived. `spaLoadingTemplate: false` leaves the page blank. With a strict `style-src` in CSP
the screen needs `'unsafe-inline'` or your own template: without styles the text about slow loading is visible immediately.

Add `<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>` to your own template: without it Safari will not
show the screen until all web fonts from the CSS or the app itself have loaded. Without `position:absolute` the canvas would take up 300×150 and shift the screen.
Put the template's styles before the markup.

The new image has no chunks of previous builds. With a CDN (`app.cdnURL`) the tab gets them from there, and if it could not reach the CDN, from the server, and it is the server that
goes to the CDN for the old chunk. Without a CDN the server itself serves them from the bucket to which the rollout publishes chunks: `stack.deployGuard.oldChunksFrom: 'https://my-app.fra1.digitaloceanspaces.com'`. The address is public, the pod does not need storage keys; on a
test stand `NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM` changes it. The package sets the routes, cache rules and `immutable` for `/_nuxt/` and `/_fonts/`
itself.

A file of `public/` named in a template (`<img src="/logo.svg">`) comes from the site itself, `app.cdnURL` or not: the rollout publishes only the build. In CSS `url(/logo.svg)` still
leads to the CDN, so keep the pictures of your styles in `app/assets/`.

For a pod with its own `networkPolicy`, open port 443 of the address at which the bucket answers from inside the DigitalOcean network: it is private, and an "outbound" rule
that excludes private networks does not let traffic there. You can find it out from the pod: `Bun.dns.lookup('my-app.fra1.digitaloceanspaces.com')`.

The server sets `Cache-Control` on responses that lack it, and `x-app-build-id` on all of them. The colors and font of the screens are `stack.deployGuard.theme`.

## Server

```ts
// server/plugins/graceful-shutdown.ts
import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

export const { plugin, budgetMs } = defineGracefulShutdown({
  requestsTimeoutMs: 20_000,
  drain: [{ name: 'задачи', close: jobs.stop, timeoutMs: 30_000 }],
  close: [
    { name: 'соединения шины', close: jobs.close, timeoutMs: 5_000 },
    { name: 'Redis', close: closeRedisClients, timeoutMs: 2_000 },
    { name: 'Postgres', close: closeDbPool, timeoutMs: 5_000 },
  ],
})
export default plugin
```

On SIGTERM the readiness probe immediately answers 503, requests and jobs run to completion, then clients and pools are closed in order. The bus is closed
in two phases, `stop` and `close`: while requests and jobs are finishing, they enqueue new jobs (see «Jobs»). `budgetMs` is the worst case; it must
fit into `terminationGracePeriodSeconds`, and a guard checks this. Without the plugin the process will wait only for requests. Nitro's `close` hooks are not
called in prod: closing a pool must be a step.

Shutdown waits for work after the response (`event.waitUntil`) together with requests. Write the project's middleware with `defineMiddleware` from `nitro`: the one from
`nuxt/server` replaces the request, and `waitUntil` in the endpoint behind it throws.

```ts
// server/api/health/ready.get.ts
import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

export default defineReadiness({ db: () => db.execute(sql`select 1`), jobs: jobs.startupBarrier })
```

Readiness is a one-time startup barrier. A blip of the shared database must not throw all pods out of load balancing at once.

WebSockets are enabled by `stack.server.websocket: { path, maxFrameBytes, backpressureLimitBytes }`. A `server/server.ts` file and your own `nitro.entry`
are incompatible with the package: the build will say so.

The server rejects a request body larger than 128 MB with an explanatory message. For an endpoint that reads it as a stream, the limit is set by `stack.server.bodyLimitsMb: { '/api/uploads': 500 }`.
In an address with an id `*` stands for one whole segment: `'/api/files/*/content'`. An exact address goes before a pattern.

## Permissions and session

An ability is a synchronous function of the user plus a refusal text. The session is read by the endpoint wrapper, not by the `request` hook: Nitro swallows a hook's error and
lets the request through without a user.

| Subpath          | What is in it                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `/access`        | abilities and permissions; shared by server and browser                                                                                  |
| `/access/server` | session reading and endpoint wrappers                                                                                                    |
| `/access/client` | `can`, sign-in with return, waiting for the session and watching it                                                                      |
| `stack.access`   | `<Can>`, `<Cannot>`, page gate and the session request together with the HTML; `true` or `{ deniedRedirect, publicPages, earlySession }` |
| `/test/access`   | sign-in for an endpoint unit test, a guest crawl of the API and the [permission table](docs/access.md)                                   |

```ts
// shared/utils/abilities/users.ts — the export name is the key
import { anyPermission, defineAbility, permission } from '@mttzzz/nuxt-stack/access'

export const viewUsers = permission('viewUsers') // a permission: it is granted to roles
export const viewPeople = anyPermission('viewUsers', 'editUsers') // any of; not a permission itself
export const editPartner = defineAbility(
  (user, partnerId: string) => user.partnerIds.includes(partnerId),
  'Вы не админ этого партнёра',
)

// shared/utils/abilities.ts — the only list of modules
import * as users from './abilities/users'

export const abilities = { users }

// shared/types/access.d.ts — the types of keys, pages and event.context.user come from here
import type { abilities } from '../utils/abilities'
import type { SessionUser } from './session'

declare module '@mttzzz/nuxt-stack/access' {
  interface Register {
    user: SessionUser
    abilities: typeof abilities
  }
}
```

`permissionCatalog(abilities)` gives the permissions with their domains, for the role matrix and for checking keys from the database; a permission whose key does not match the export name is
an error. Domains go in list order, and permissions within a domain alphabetically: JavaScript does not preserve the order of exports in a file. If you need your own order,
sort, for example, by the list of labels. `allows(ability, user, …args)` is a check without an event.

Roles and the database are typed with `PermissionKey`, which covers permissions only. **But in the user type, `permissions` must be declared as `AbilityKey[]`**: permissions are derived from
abilities, abilities from the user, and with `PermissionKey[]` the types would close into a circle.

### Server

```ts
// server/plugins/session.ts
import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  isBanned: (user) => user.banned === true,
})

// server/api/partners/[id].patch.ts
import { authorize, defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'

export default defineProtectedEventHandler(viewUsers, async (event) => {
  const partner = await findPartner(getRouterParam(event, 'id', { decode: true }))
  authorize(event, editPartner, partner.id) // second step: the permission depends on what was loaded
  return updatePartner(partner, await readBody(event), event.context.user)
})
```

| Who came                                      | Response                    | `data.code`           |
| --------------------------------------------- | --------------------------- | --------------------- |
| signed in, no permission                      | 403 with the ability's text | `FORBIDDEN`           |
| guest; session expired; user deleted          | 401                         | `UNAUTHORIZED`        |
| blocked                                       | 403                         | `ACCOUNT_BANNED`      |
| the session cannot be read                    | 503 and `Retry-After`       | `SESSION_UNAVAILABLE` |
| sent a null byte, and it reached the database | 400                         | `BAD_REQUEST`         |

- `defineAuthenticatedEventHandler` lets in anyone who is signed in: the resource itself decides access. For your own wrapper there are `protect(event, ability)` and
  `authenticate(event)`, for a socket `readSession(headers)`: its `unavailable` does not mean "you are not signed in", close with code 1013.
- Your own wrapper on top of `protect` also needs `refuseUnstorable(event, handler)`: without it a null byte in a request gives 500, not 400.
- **An endpoint without the wrapper checks neither the sign-in nor a ban.** The wrappers do not trust a ready-made `event.context.user`.
- The request body is not buffered in memory and is read once: a second read is an error.
- `isBanned` looks at what `read` returned: with Better Auth's `cookieCache` a block would take effect with a delay.
- Read the user in `customSession` with `.catch(rethrowSessionReadFailure)` from `/better-auth`: otherwise a database failure leaves
  `/api/auth/get-session` as an empty 500.
- When the session could not be read, one line per minute is logged with the number of skipped ones: warn if the cause is in the database, and error if it is in the code. For your own log, use
  `onReadFailure`.

### Browser

```ts
// app/plugins/session.client.ts
import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin({
  name: 'session',
  setup() {
    provideAccess({ session: useSession(), abilities })
    watchSession({
      unavailable: (kind) => notifyUnavailable(kind), // 503 on a person's action; the screen itself reports reads
      ended: () => {
        if (!isSigningOut()) endSession() // was signed in, and the session is gone; the project recognizes its own sign-out itself
      },
    })
  },
})

// app/middleware/01.auth.global.ts
import { signInRedirect } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined) return navigateTo(...target)
})

// app/pages/invite/[code].vue
definePageMeta({ access: 'public' })
```

```ts
// app/pages/auth/signin.vue
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'

const busy = ref(false)
const openTarget = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

async function submit() {
  busy.value = true
  /* A network drop is an exception, not `error`: without catch the form would stay busy forever. */
  const { error } = await signIn.emailOtp({ email, otp }).catch((cause: unknown) => ({ error: cause }))
  if (error) busy.value = false
  else await openTarget() // after the response, not from onSuccess
}
```

```vue
<script setup lang="ts">
definePageMeta({ ability: 'viewUsers' }) // with arguments from the address — { name: 'editPartner', params: ['id'] }
</script>

<template>
  <Can :ability="editUsers"><UserForm /></Can>
  <UButton v-if="can(editPartner, partner.id)" />
</template>
```

- Permissions in the browser are a convenience, not protection: the server guards the data.
- `can` also accepts an ability name: a menu stores keys as strings. An ability that throws means "not allowed" and an issue; on the server it is a 500.
- The page gate runs after the project's middleware. No permission gives a 403 error page, and with `deniedRedirect` a redirect there; if that is closed too, the error
  page. There is no gate on the server: only the browser knows the session.
- `waitForSession({ required: true })` does not take a failed read or a silent server for "not signed in": after a failure it rereads every 5 seconds, with no
  response it rereads after 30 seconds and then half as often, and after two minutes it shows a 503 screen. All this time the loading screen is visible, and there is no report that the application failed to start.
- **The "who is signed in" request goes out with the HTML,** without waiting for the page code, and its response goes to the first read of the Better Auth client: data
  arrives one server round trip earlier. The project does not need to write anything for this. It is sent where the page waits for the session: on closed pages and
  on the sign-in page, which takes a signed-in user away; pages with `access: 'public'` do not have it. If it fails, the application asks itself, as it would without it.
  If the Better Auth endpoints are not on `/api/auth` or the client sends its own headers, nobody will take the early response; turn it off:
  `access: { earlySession: false }`.
- The sign-in page is `/auth/signin`. A guest lands on it with `?redirect=`, and after sign-in goes where they were heading, including when they signed in in a neighboring
  tab. A foreign address or the sign-in page itself in `?redirect=` means the home page. With a signed OAuth request (`?sig=…`) the sign-in page is not
  left: the Better Auth response leads onward. The checked address on its own is `returnPath(route.query.redirect)`.
- Without sign-in only the sign-in page and pages with `definePageMeta({ access: 'public' })` are open — everything else, including an address that does not exist, is closed.
  Your own conditions (end of session, layout) can see the flag in `route.meta.access`. An open page does not wait for the session; if it needs the answer, let it
  wait itself: `waitForSession({ required: false })`. `signInRedirect(to, { required })` takes precedence over `access`.
- A page added by a module, where there is nowhere to put `definePageMeta`, is opened by a setting:
  `access: { publicPages: ['/docs'] }` (this also covers `/docs/:pathMatch(.*)*`). An address without a page is a build error.
- `access: 'public'` together with `ability` is a 500 error on that page.
- Return to `/api/…`: the tab goes to the home page, and once that is shown, the browser itself opens the address — a file response does not change the tab, and otherwise
  it would stay on the sign-in page, and a refresh would download the file again. A page or JSON response will still end up on screen.
- Call `openTarget()` after the sign-in response, not from `onSuccess`: Better Auth asks the store to reread the session only after it, and a navigation
  from inside would return the person to the sign-in page.
- `ended` arrives when a signed-in user stops being one, however the tab learns of it: a 401 from our API, a sign-out in a neighboring tab, return
  from sleep, a deleted user. **A sign-out in this tab is also a loss**, told apart by the project's flag. `ended` does not arrive for a guest, and a failed
  session read is not a loss.
- `watchSession` sees `fetch` and `$fetch`. For XMLHttpRequest and your own retries there are `sessionProblem(status, body)` and
  `unavailableKind(status, body)`: whose 503 it is — the application's, which failed to read the session, or the gateway's. `body` is the parsed JSON of the response.

### Tests

```ts
import { guestAccess, withSession } from '@mttzzz/nuxt-stack/test/access'

await handler(withSession(event, { user })) // or 'guest', 'banned', 'unavailable'

await guestAccess({
  host: stack.host,
  open: { 'GET /api/health/ready': [200, 'probe'], '* /api/internal/**': [404, 'internal listener'] },
})
```

`guestAccess` calls every build route under `/api/**` as a guest and requires 401 `UNAUTHORIZED`. It takes the routes from
`.output/server-routes.json`, which `stack.access` writes. List everything open in `open`, with its status and reason; an extra entry is also an error.
An entry `/api/files/**` opens everything under the prefix, but if the build has the catch-all `[...key].ts` itself, only that.

`accessTable` does the same with every role, with its own record and with another's, and asks the database what the request changed — [docs/access.md](docs/access.md).

## Postgres, Redis, network, mail, Better Auth

```ts
import { createBetterAuthLogHandler, portal } from '@mttzzz/nuxt-stack/better-auth'
import { createMailer, gatewayTransport } from '@mttzzz/nuxt-stack/mail'
import { retryOnFreshConnection } from '@mttzzz/nuxt-stack/net'
import { createPostgresClient, devSingleton } from '@mttzzz/nuxt-stack/postgres'
import { createRedisClient } from '@mttzzz/nuxt-stack/redis'
```

- `createPostgresClient` is ready for PgBouncer: no prepared statements and a deadline on every query. A text that drizzle (or `client.unsafe`) sends goes in one round
  trip from the second time on, one at a time on each connection (more of them at once wait in the pool, `max` is how many go together); one with a JS array, a bare `Date` or a string that is itself JSON (`'12.50'`, `'{…}'`) among its values takes two, as does a tagged
  statement of the client. Error classification is there too:
  `isUniqueViolation`, `isForeignKeyViolation`, `isDatabaseQueryFailure`, `isTransientPgError`, `rootCauseMessage` (without the value Postgres quotes in
  errors of class 22: it may go into a log, a table or an answer). `createTransientGate`
  says whether to stay silent about a drop: for the first minute, yes; a planned switchover of the pooler or master passes on its own.
- `createRedisClient(role, options)` logs a drop as one line and raises an alarm if there is no connection for a minute. It notices within 5 seconds a node that went silent without
  closing the connection; within 8 a command fails, even if new connections are silent too. For commands that wait
  longer (`BLPOP`, `XREAD BLOCK`), set your own `socketTimeout` and `commandTimeout`. `closeRedisClients` closes them all.
- `retryOnFreshConnection` retries a request exactly once when the server closed a keep-alive connection without responding. Whether it received the request cannot be
  seen, so the request must tolerate a repeat.
- `createMailer(() => gatewayTransport(…))` or `smtpTransport(…)`: the first send reads the settings. A server that is not deployed
  ([the sign](docs/telegram.md#only-a-deployed-server-writes)) sends only to a mail server beside it, such as the mail catcher of a lane:
  loopback, a private address, a name of one word (`mailpit`) or one ending in `.svc`, `.local`, `.internal`, `.localhost`, `.test`, `.invalid`.
  With any other host `send` throws before it connects.
- `portal({ open })` is a Better Auth plugin: from outside only sign-in and the named endpoints respond, and the client address is taken from the part of
  `X-Forwarded-For` that the gateway writes, not the client ([docs/sign-in.md](docs/sign-in.md#what-responds-to-the-outside--portal)).

## Jobs

```ts
import { ASSETS_ROTATION, createJobs, defineQueues, defineSchedules, SCHEDULE_TICK } from '@mttzzz/nuxt-stack/jobs'

const queues = defineQueues({
  'emails.send': {
    expireInSeconds: 60,
    retentionSeconds: 86_400,
    deleteAfterSeconds: 86_400,
    retryLimit: 3,
    retryDelay: 2,
    retryBackoff: true,
  },
  'reports.daily': { ...SCHEDULE_TICK, expireInSeconds: 600 },
  'assets.mark': ASSETS_ROTATION,
  'assets.gc': ASSETS_ROTATION,
})

export const jobs = createJobs({
  name: 'my-app',
  queues,
  schedules: defineSchedules(
    {
      'reports.daily': { cron: '0 3 * * *', missed: 'once' }, // UTC
      'assets.mark': { cron: '15 4 * * 1', missed: 'once' },
      'assets.gc': { cron: '40 4 * * *', missed: 'once' },
    },
    queues,
  ),
})

// server/plugins/jobs.ts
export default jobs.plugin(() => {
  void jobs.work('emails.send', emailSchema, sendEmail)
  void jobs.workSchedules({ 'reports.daily': report, 'assets.mark': assets.mark, 'assets.gc': assets.sweep })
})
```

Production takes jobs; dev does with `NUXT_WORKERS=1`, the test server never. Only a release with `NUXT_JOBS_SCHEDULE=1` runs schedules. **Never change the
bus name:** rows of the former name will stay in the database, and every tick will run twice.

In a second deployment of the same image that only sends jobs, you must also pass `consumes: () => false` to `createJobs`: it then has no consumers,
supervision or schedules, it does not change queue settings, and its readiness does not wait for the bus.

**One job at a time per queue and process**, and after a short one the consumer sleeps until its next poll. The fourth argument of `jobs.work` changes that:
`concurrency: 4` does four side by side, `burst: true` asks for the next job at once (not for a service that limits requests), `groupConcurrency: 1` lets one
job of a group run at a time in all pods, the group being named when sending: `jobs.send(queue, body, { group: { id: accountId } })`. Whoever must not wait
behind long work gets a queue of its own. A repeat that will not help (access revoked, the record gone) is `throw new FinalJobError('why')`: the job fails at
once.

**Leave `pollingIntervalSeconds` at its 5 s** unless somebody waits: `jobs.send` wakes the consumers of its own process at once. A job sent inside
a transaction (`{ db: fromDrizzle(tx, sql) }`) is not there yet, so say `jobs.wake('emails.send')` once the transaction has committed. The interval matters
only for what nobody in this process has announced: a job sent by another pod or with `startAfter`, and a repeat. Every
consumer asks the shared database that often, day and night: fifty queues at 0.5 s are a hundred queries a second from each pod.

**One event per failed job**, within 15 seconds. Copies of failed jobs are collected by the service queue `<bus name>.lost`, and
the package reads it and reports by the recorded outcome: attempts exhausted, body does not match the schema, or «задача потеряна» — the handler did not finish within
`expireInSeconds`, the pod was killed, the shutdown did not wait long enough. A tick whose pod went away does not count as an event: the next one comes on schedule.
A handler that reports the last failure itself (`lastAttemptLevel: 'info'`) must stay silent if `job.signal` has fired: the package will report
this job. Each queue has its own issue in Sentry: a failure of one does not hide a failure of another.

The outcome of a completed job survives a pooler restart: while there are no connections, the write is retried for up to a minute. If it is not written even then, the job will run a
second time, so the handler must be idempotent.

The network to the pooler also dies silently: the kernel waits about 16 minutes for a response on such a connection. So a bus query has a deadline of 60 seconds, and
table maintenance has 10 minutes: one that does not respond in time tears down all of the bus's connections, and the next one opens new ones.

**Shutdown is in two phases.** `jobs.stop` closes intake: consumers, supervision and schedules take nothing new, started jobs finish.
Sending keeps working, because jobs are put by those handlers as well as by requests that the shutdown waits for — even if the bus had not yet been
started in the process. `jobs.close` waits for started sends, refuses new ones and closes connections. Both phases fit into the allotted time even on a dead
network; a job whose outcome did not get written will be timed out (marked failed) by supervision. `jobs.close` alone is enough for a script: without `stop` it does that first too.

`heartbeatSeconds` is the deadline of the "alive" mark that the worker refreshes: a killed pod's job is timed out (marked failed) by it, not at the end of `expireInSeconds`. In
`SCHEDULE_TICK` and `ASSETS_ROTATION` it is 180 s: a live tick survives a network drop of up to two minutes, and a second one does not start beside it. A queue
with a budget of three minutes or less needs `heartbeatSeconds: undefined`, and do not set your own number below a minute and a half.

## Migrations

```ts
// scripts/migrate-prod.ts — built by `bun build --target=bun` into a single file and run as a separate Job before the pods are updated
import { pgBossSchema } from '@mttzzz/nuxt-stack/jobs/migrate'
import { migrate } from '@mttzzz/nuxt-stack/migrate'

await migrate({ steps: [pgBossSchema({ name: 'my-app' })] })
```

Under one lock: drizzle migrations, then the steps. The step installs the pg-boss schema from scratch or upgrades it to the version of the installed package. A database with a
newer schema (the image was rolled back) is left untouched. A step marked first, `{ ...voiceSchema(), isFirst: true }`, goes before the drizzle migrations: for a migration that
moves old rows into the tables of the step.

**A migration does not stand in line for a table.** A statement that wants a table for itself waits behind whoever reads it, and everybody after waits behind the statement. So
the transactions of the migrations (drizzle's, and those of the steps that change a table in use) give a lock up after 1.5 s (`lockTimeoutMs`: above `deadlock_timeout`, only after
which autovacuum gives way) and are made again after a pause that grows from 0.5 s to 5 s, for 3 minutes in all of one run (`totalMs`). Then the rollout fails: the message names
the table and who holds it, and nothing of the refused transaction is in the database. `migrate({ patience: { lockTimeoutMs: 3000, totalMs: 300_000 } })` changes the numbers,
`patience: false` waits as long as it takes.

A step of your own and `after` get the same with `await patiently(client, (sql) => sql.unsafe('alter table …'))` from `@mttzzz/nuxt-stack/migrate`: one transaction, made again
from its start, so nothing but work with the database belongs in it. On a client of your own, outside `migrate`, the numbers are the default ones and the refusal does not name
the holder.

What it costs:

- a table that somebody holds longer than the lock timeout again and again for 3 minutes (a transaction left open, long reports one after another) fails the rollout, where the
  migration used to stop everybody until it got the table;
- drizzle applies all pending migrations in one transaction, so one refusal undoes and repeats all of them: a long backfill runs again, and a row somebody holds longer than the
  lock timeout counts too. Keep a big backfill apart from the change of a table in use, in an earlier rollout;
- what cannot run in a transaction (`create index concurrently`) still has to end it itself, with `commit;` before. What follows waits as long as it takes; a migration refused
  after its own `commit` is not made again, part of it is in the database already.

**Raise a major pg-boss schema version in two rollouts:** first the version that can work on the newer schema, then the one that changes it. Otherwise
a rolled-back image will not start.

## Storage

```ts
import { createStorage } from '@mttzzz/nuxt-stack/storage'
import { createAssetRotation } from '@mttzzz/nuxt-stack/storage/assets'

export const storage = createStorage(() => useRuntimeConfig(), { acl: 'public-read' })
export const assets = createAssetRotation(storage) // publish, mark, sweep
```

The address and keys are `NUXT_DO_SPACES_{BUCKET,URL,KEY,SECRET}`; for S3 with path-style addressing also `NUXT_DO_SPACES_FORCE_PATH_STYLE=true`. User
files are uploaded by the browser via `presignUpload`: size, type and ACL are fixed by the signature, and the pod does not accept file bodies. Check the address that the browser
sends afterwards against the record's directory: `storage.keyUnder('avatars/7', url)`. `keyOf` only answers "the file is from our bucket".

Chunks of past builds stay in the bucket: a tab with old HTML finds its files there. A chunk is kept alive by the upload during rollout and by the
weekly `mark`, and `sweep` deletes what nobody has touched for 30 days.

A chunk goes to the bucket compressed: instead of the file, its `.br` copy from the build, under the same name and type, with `Content-Encoding: br`. The CDN serves it
as is rather than compressing it more weakly on the fly. There is no uncompressed copy: Nuxt pages need import maps, and every browser that has them accepts brotli over https.
Files without `.br` (images, fonts, everything smaller than 1 KB, and a build with `compressPublicAssets: false`) are uploaded as they are. Your own script that fetches
a chunk from the bucket or from the CDN needs a client that understands `br` (`fetch` does, `curl` with `--compressed`).

## Test stand

```ts
// test/stack.ts
import { defineTestStack } from '@mttzzz/nuxt-stack/test/stack'

export default defineTestStack({ port: 3401, dbBase: 'my_app_test', migrate: ['bun', 'scripts/migrate-prod.ts'] })
```

```ts
// `bun test` preload; for Playwright the same goes in `globalSetup`
import stack from '../stack'

await stack.assertReady()
```

The run brings up the stand itself: it builds the production build, applies migrations, starts the server and waits until it responds. The stand lives as long as at least
one run is going, plus another 12 seconds, so two runs in parallel and `bun test a && bun test b` make do with one. If the sources have changed, the next run
rebuilds; if the migrations have, it applies them. The build, the migrator and the server see only `.env.test`: there are no real secrets in them. The log is
`.tmp/test-stack/server.log`.

```json
{ "test:server": "nuxt-stack test:server", "test:down": "nuxt-stack test:down" }
```

`test:server` keeps the stand up between runs too, until you stop it: Ctrl+C or `test:down`. Details: [docs/tests.md](docs/tests.md#stand).

## Guards

```ts
// test/unit/infra/stack-guards.test.ts
import { stackGuards } from '@mttzzz/nuxt-stack/test/guards'

import { budgetMs } from '../../../server/plugins/graceful-shutdown.ts'

stackGuards({
  serverModules: {
    allowed: { orders: ['partners'], partners: [] },
    above: { 'server/utils/auth.ts': 'вход собирают из модуля и почты' },
  },
  shutdownBudget: { budgetMs },
  laneBuckets: { prod: 'my-app', dev: 'my-app-dev' },
  imgproxy: { skip: 'картинки не обрабатываем' },
})
```

A guard is a test that reads the project files and goes red where the breakage would otherwise show only in production: different Bun versions in images, a shutdown
deadline longer than the pod's grace period, a second copy of Vue, a drizzle filter that silently drops a condition. The full list is `STANDARD_GUARDS` in
`src/test/guards/index.ts`; each can also be called separately. A guard is turned off only with a reason: `{ skip: '…' }`. If it found dozens of places,
[there is no need to fix them all at once](docs/defaults.md#adopt-without-fixing-everything-at-once).

`serverModules` enforces the server layers: the platform (`shared/` and `server/` outside modules), modules above it, and above them those that assemble them. An import, a
type import too, must lead only downward: otherwise modules close into a cycle through `server/utils`. Routes, plugins, middleware and Nitro tasks stand above
the modules by their location. Any other file that uses a module must be listed in `above`, and after that nothing below may import it. This does not
overlap with `routeShape.glue`: that one holds routes that have their own logic.

The `publicPages` guard holds the list of open pages with reasons, like `guestAccess` for endpoints:

```ts
stackGuards({
  publicPages: {
    'app/pages/auth/signin.vue': 'вход',
    'app/pages/invite/[code].vue': 'приглашение открывает тот, у кого ещё нет учётной записи',
    '/docs': 'описание API для чужих разработчиков',
  },
})
```

The key is a page file or an address from `stack.access.publicPages`. It goes red on an open page without a reason, on a superfluous entry, and on `access:
'public'` together with `ability`. Pages opened by their own `required` are not seen by the guard.

`bun test --changed` does not see such tests, because they read files rather than import them. In pre-push they run as a separate command; the
`prePush` guard enforces this.

## Commands

| Command                                            | What it does                                                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `nuxt-stack check [--full] [--retry]`              | [all project checks in one go](docs/checks.md) and a verdict that can be trusted                                                       |
| `nuxt-stack prepare`                               | `nuxt prepare`, but only when `.nuxt` would change from it                                                                             |
| `nuxt-stack test:server`, `test:down`              | keep the test stand up between runs; stop any                                                                                          |
| `nuxt-stack inspect`                               | [inspect every portal page on the stand](docs/inspect.md#portal-crawl--nuxt-stack-inspect)                                             |
| `nuxt-stack publish-assets`                        | upload the build chunks to the bucket; run it from `.output`                                                                           |
| `nuxt-stack split-output <.output> <куда> [слоёв]` | split the build into image layers                                                                                                      |
| `nuxt-stack data-checks [server/checks.ts]`        | ask [questions about the data](docs/data-checks.md) of the database from `POSTGRES_URL`; read-only                                     |
| `nuxt-stack compare <адрес сайта>`                 | [whether the build will give a visitor something different](docs/release.md) than the production site: exit code 0 means the same      |
| `nuxt-stack check:live <адрес сайта>`              | [whether the site is alive after rollout](docs/release.md#is-the-site-alive--checklive): without sign-in, emails or writes             |
| `nuxt-stack deps-freshness`                        | which versions outside `package.json` have fallen behind: Bun, the rollout template, imgproxy and your own from `scripts/deps-pins.ts` |

## Development

```sh
bun install
bun run fmt:check && bun run lint && bun run typecheck && bun run test
```

The tests need real Postgres, Redis, S3, full Chromium and WebKit; how to install them can be seen in `.github/workflows/ci.yml`.

Release: raise `version` in `package.json`, record the changes in `CHANGELOG.md`, wait for green CI on `main` and put the tag `vX.Y.Z`. Major
if a project needs to change something on its side. Projects pin a tag and each updates with its own commit.
