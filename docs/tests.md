# Test kit

## Unit tests without network — `/test/unit`

A `bun test` preload: unit tests do not reach the outside, and the real database is open only to a file that asked for it.

```ts
// test/setup/unit-preload.ts
import { unitPreload } from '@mttzzz/nuxt-stack/test/unit'

unitPreload()
```

```ts
// test/unit/orders-db.test.ts
import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'

const url = allowDatabase() // address from the environment's POSTGRES_URL
```

`bun test ./test/unit --preload ./test/setup/unit-preload.ts`. The preload reads `.env.test` as fallback values, sets `BUN_UNIT_TEST=1`,
replaces `POSTGRES_URL` with an address where nobody answers, and lets `fetch`, `WebSocket`, `Bun.connect`, `Bun.SQL`, `node:net`,
`node:tls` and `node:http` reach loopback only. The default client `Bun.sql` and `new Bun.SQL()` without an address lead nowhere.

- A refusal names the address, the test and the file, and fails the test even if the code swallowed the error. A test replaces its own `fetch` as before.
- The preload goes in the unit test script, not in `[test]` of `bunfig.toml`: from there it would forbid the network to integration tests too.
- `allowDatabase()` is a permission for one file. No `POSTGRES_URL` is an error, not a skip; a database that is not `…_dev`, `…_test` or `…_w<N>` is an error too. Do not
  wrap the call in `try` or `skipIf`: a file without a database would pass green.
- If the database is behind a pooler and the test connects under a role it created itself, `allowDatabase({ direct: 'postgres.example.com:5432' })` also opens to this file the
  direct address of the same database. The function still returns the address from `POSTGRES_URL`; replace the host in it yourself.
- This is the environment's database (in a lane, the dev database): a test that changes the schema or clears tables must create its own `…_w<N>` next to it.
- Not intercepted: Bun's clients running on their own code (`Bun.fetch`, `Bun.redis`, `Bun.S3Client`), DNS, child processes and workers.

## A bad service — `/test/bad-service`

A third-party service stays silent, cuts off the response or sends a page instead of data, the client turns this into `null`, and a person reads «такого нет». This suite for
`bun test` puts up a real server on loopback that behaves exactly like that, and compares the words: what the client returned or threw is what the person will see.

```ts
// test/unit/warehouse.test.ts
import { badServiceRules } from '@mttzzz/nuxt-stack/test/bad-service'

import { findItem } from '../../server/utils/warehouse'

badServiceRules('клиент склада', {
  call: (baseUrl) => findItem(7, { baseUrl, timeoutMs: 1000 }),
  healthy: () => Response.json({ id: 7, name: 'Стол' }),
  none: () => new Response(null, { status: 404 }), // an honest «такого нет»
  withinMs: 3000, // the client's deadline including retries, plus a margin
})
```

The service stays silent, trickles the response byte by byte, cuts it off halfway, sends an empty response or an HTML page with status 200, fails to answer the gateway in time (504),
is down (503), asks to come back in a minute (429 and `Retry-After: 60`), and renames each field of the healthy response in turn. Every time the client must:

- say at least something no later than `withinMs`;
- say something other than what it says for «такого нет», and other than what it says for a healthy response: neither the same words nor a value with a hole in it;
- after a 429, not come back sooner than asked: a client that cannot wait that long says so at once instead of cutting the pause to its own limit;
- with `changes: true`, not send a second time a request that may have been executed. Retrying is allowed after 4xx and 503: with those the service did not accept it.

When it goes red, the error contains what the person would see: «служба молчит, а клиент отвечает как на «такого нет»: null».

- **Give the client the deadline as a setting.** The suite waits it out for real, twice: while the service is silent and while it trickles. If there are many clients, gather them in
  `describe.concurrent`.
- `timeout` in `ofetch` 1.x ends at the headers and will not cut off a response that is being trickled. A deadline for the whole thing comes from `signal: AbortSignal.timeout(1000)`.
- Put into `healthy` only the fields the client cannot do without: optional ones get renamed too. If the client looks only at the status, use `healthy: () => new Response()`.
- `changes: true` is for an order, a payment, an email. If the service recognizes a repeat itself, by an operation key, do not set it.
- Quirks of your own service go in `own`: `{ 'прислала пустой список': () => Response.json([]) }`, if it is never empty.
- The service answers every request the same way. Test a multi-step client (token, then order) one step at a time, and supply a ready token yourself.
- If the client remembers past responses, failures or the pause after a 429, create it inside `call`. There too, remove times and request numbers from the response: it
  is compared as a whole.
- A client may also report a failure with a value: `{ ok: false, reason }`. The suite will not see a hole inside ready-made text («Товар undefined»): give it
  a function that returns the fields.
- A retry from the job queue does not come into this: the suite sees one call.

## Component tests — `/test/component`

A `bun test` preload: happy-dom and `.vue` files compiled as in Nuxt — the project's auto-imports and components come from `.nuxt`. You need your own
`@happy-dom/global-registrator`, and `nuxt prepare` before the tests.

```ts
// test/setup/component-preload.ts
import { beforeEach } from 'bun:test'

import { componentPreload } from '@mttzzz/nuxt-stack/test/component'

await componentPreload()

const { cleanup } = await import('@testing-library/vue')
const { createPinia, setActivePinia } = await import('pinia')

beforeEach(() => {
  cleanup()
  document.body.innerHTML = ''
  setActivePinia(createPinia())
})
```

```ts
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'

mockNuxtRuntime({ useRoute: () => ({ query: {} }), useToast: () => ({ add: () => {} }) })
```

- **`vue`, `pinia`, testing-library in the preload — only `await import()` after the call.** A static `import` would load Vue before the DOM.
- `$fetch` from `mockNuxtRuntime` and from the `stubs` file also becomes `globalThis.$fetch`, as in the app: `/tables` and `/operations/client` make their calls with it.
- The Nuxt runtime (`useRoute`, `$fetch`, `useState`, Nuxt UI's `useToast` …) throws with a hint until it is replaced via `mockNuxtRuntime`.
  `definePageMeta` and `useSeoMeta` do nothing, `defineNuxtPlugin` and `defineNuxtRouteMiddleware` return what they were given. Your own stubs with
  state go in a file: `componentPreload({ stubs: 'test/setup/stubs.ts' })`, each of its exports takes precedence over the auto-import.
- **A stub on `globalThis` has no effect where the name is supplied by an import.** Move `Object.assign(globalThis, { reloadNuxtApp })` into
  `mockNuxtRuntime`, and a library's name (VueUse) into `mock.module` of the library itself.
- Nuxt's timers (`setInterval`, `requestIdleCallback`, `cancelIdleCallback`) remain browser functions: a test's fake timers
  replace them as usual. The page address is `http://localhost/`; `happyDOM.setURL` sets your own.
- Plain `.ts` files under `app/` get the libraries, the stubs and only `shared/utils`, so that a test does not pull in the login client. For more directories:
  `tsDirs: ['shared/utils', 'app/utils']`. `.vue` files see everything they see in the build.
- The project's components are wired in automatically; components from `node_modules` (`UButton`) are not: you must supply them in the test, through `global.components` or `global.stubs`.
  A component registered by the test takes precedence, over your own one too. `import { UIcon } from '#components'` works the same way.
- The project's child components are imported statically, as in the build: the test loads the whole chain, even the part replaced in `global.stubs`. If the chain contains
  a library module with `#imports` or `#build` (`@nuxt/ui/components/prose`), replace it with `mock.module` before importing the page.
- You added a composable or a component and the test does not see it: `nuxt prepare` has not run yet.

## Stand

A production-build server and its database, on which the integration and browser tests run. The description is `test/stack.ts`, covered in the
[README](../README.md#test-stand); the run starts the stand itself.

```ts
// test/setup/integration-preload.ts
import { beforeAll } from 'bun:test'

import { truncateAll } from '../helpers/db'
import stack from '../stack'

await stack.assertReady()

beforeAll(truncateAll)
```

- **At the top level of the preload, not in `beforeAll`:** a hook has its own time limit, and the build does not fit into it. In Playwright's `globalSetup`, as the first
  line. Before `assertReady()` the database may not exist yet: the stand creates it.
- If there is no stand, the run starts it and writes a line about this to stderr. It shuts down 12 seconds after the last run, however that run ended:
  Ctrl+C and `kill -9` leave nothing behind. A build already started is finished by the stand first: the next run gets it ready-made.
- Two runs in parallel share one build, one server and **one database**. Those that touch only their own data get along: for example, e2e, where each test
  creates its own user, and integration that does not touch rows belonging to others. A run that clears tables, as in the example above, will wipe
  its neighbor's data — run it separately.
- If the sources changed after the build, a new run starts the stand anew, and if another run is still going on the previous build, waits for it to end. An edit
  in the middle of tests does not affect them. `--watch` and `--ui` count as one run while they are open: to get a new build, restart them.
- If the sources changed during the build, the stand builds again, up to three times, and the tests run on the code that is on disk; the run says
  so with a line in stderr. If the stand description itself changed, the run refuses and asks you to start it once more: it has already read the previous one. A build
  that itself rewrites files in `app`, `server` and its other inputs will therefore not bring up the stand: let it write to `.nuxt`.
- If the `drizzle` directory or a file from `migrate` changed, the stand restarts with migrations applied, without a build. If migrations are kept somewhere else, name the directory in
  `buildInputs`: the stand will notice it too, but at the cost of a build.
- The news of `stack.voice` in `changelog` are a source like the rest; a folder of another name goes into `buildInputs`.
- **A database behind a pooler in transaction mode** (a lane with `[pooler]`, as the cluster has it) keeps no session: a lock or a `SET` stays on whichever
  server connection took it. What needs a session goes past the pooler, by `HOSTSTACK_DB_DIRECT_HOST` and `HOSTSTACK_DB_DIRECT_PORT`, the direct address of the
  same Postgres; no lane names it by itself, the project does, in `[env]` of `lanes/lane.toml`. `stack.directUrl` is that address; without them it is
  `stack.postgresUrl`.
- With `server/realtime.ts` the stand has real live messages: the gate and Centrifugo start with its server and go down with it, by `test:down` after a killed run
  too. See [live data](realtime.md#tests-and-nuxt-dev).
- If the build, the migrations or the server failed, `assertReady()` refuses with the exit code and the end of the log, once per run: after that, a line pointing to
  `.tmp/test-stack/server.log`, which has the whole log.
- The run probes the lane's Postgres and Redis before the build and waits 15 seconds. It waits up to three minutes for the neighbors from `readiness`: a service may become ready only
  after the stand is up. Whatever is missing is named immediately, with a line in stderr, and once more in the error if the wait ran out.
- The stand gets the environment the run was started with, not what the preload rewrote. Look for the `envWhitelist` keys in that.
- With `bun test --parallel=2` or more, the line about starting up appears only when the first file finishes: Bun holds back the workers' output.
- Linux is required: the stand identifies its own processes via `/proc`.

Manually, `bun run test:server`, for when the stand is needed between runs too: you are debugging a test or looking at pages in a browser. Runs use it as is
and do not shut it down. If the sources or migrations changed, a run refuses: stop the stand (Ctrl+C or `bun run test:down`), and the next run will start a new one
itself. Such a stand does not wait for neighbors: the run names what is missing immediately. `test:down` shuts down the checkout's stand, whoever started it.

## E2E inside the test stand — `/test/e2e`

A `test` for Playwright in which the browser does not go outside. A test fails on a foreign request (it is aborted), a foreign socket, an uncaught page error and
`console.error`. At the end of each test the stand [measures the open page](inspect.md#at-the-end-of-every-e2e): clipped, covered, past the edge.

```ts
import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
// test/e2e/fixtures.ts
import { test as base } from '@playwright/test' // or '@nuxt/test-utils/playwright'

import stack from '../stack'

export const test = standTest(base, { stack, allow: ['api.example.com', 'centrifugo'] })
```

```ts
test('обрыв показывает ошибку', async ({ page, expectedErrors }) => {
  expectedErrors.push('не удалось загрузить') // a string or a RegExp, this test only
})
```

- Run with `bun --bun playwright test`: under Node the package sources will not load.
- With `stack` the stand is checked before the first test, even without `globalSetup`. If a neighbor still has not come up, one test fails in each worker, with the neighbor's name in the error, and
  the run stops with code 130 instead of waiting out the deadline of every test. `globalSetup` with its own `assertReady()` is needed when you prepare
  the database before the tests.
- `globalTeardown` with `killBrowsers` from `/test/stack` shuts down the browsers left without their run. A neighboring run stays intact.
- What counts as your own: loopback, `baseURL`, the stand's storage, `allow` and the names that the project's `--host-resolver-rules` pointed at loopback. Your
  `launchOptions.args` are combined with the ban on resolving foreign names.
- Substitute a foreign response that a test needs with `page.route` or `page.routeWebSocket` — they take precedence. In your own `route` for everything call `fallback()`, not
  `continue()`: `continue` would send the foreign request too.
- A refusal from your own server does not fail a test: the browser itself writes to the console about 4xx, 5xx and a socket that did not open (401 on upgrade of a revoked session).
  Its other messages (CSP, module type) and the same words from the page's `console.error` do fail it.
- Browsers obtained through `connectOptions` and `launchPersistentContext` are not guarded.
- A test that goes offline right after the page has opened and waits for a notice is a race: Nuxt UI takes the code of notices when the tab is idle. Wait for
  `page.waitForLoadState('networkidle')` first.
- Better Auth serves three codes per minute to one address, and the fourth sign-in test gets 429. Give each test its own client address — with the fixture
  `extraHTTPHeaders: async ({}, use) => use({ 'x-forwarded-for': свойАдрес() })`.

## First screen — `firstScreenTest`

How much arrived over the network before the screen was ready, and how many times in a row the page waited for a response. The browser itself counts, so it also sees the icons that
the code requests on its own, the fonts, an extra request before the page, and files served without compression.

```ts
// test/e2e/first-screen.spec.ts
import { firstScreenTest } from '@mttzzz/nuxt-stack/test/e2e'

import { test } from './fixtures'

firstScreenTest(test, './test/first-screen.json', [
  { path: '/auth/signin', ready: 'input' },
  {
    path: '/orders',
    ready: 'tbody tr td + td', // not a skeleton: a row with data
    prepare: async ({ signIn }) => {
      await seedOrders()
      await signIn('manager@example.com')
    },
  },
])
```

```json
{ "/orders": { "js": 379, "css": 25.6, "font": 0, "steps": 5 } }
```

- Red when `js`, `css` or `font` differ from the accepted values by more than 4 KB **in either direction**, or the number of consecutive waits changed
  (`steps`, the first is the HTML itself). If it got lighter, accept that too: otherwise a lost preload looks like a success, and the next change eats up the margin.
  The test names the heaviest files and what arrived on each wait.
- The numbers are accepted by `env ACCEPT_FIRST_SCREEN=1 bun --bun playwright test test/e2e/first-screen.spec.ts`; the failed test names the whole command.
  Accept the first numbers with the same command too: the test does not let through a page that is not in the file.
- `prepare` receives the fixtures of your `test`, so the first argument must be a destructuring pattern. Sign in in the test's `page` or `context`: the measurement runs in the same
  `context`, in a new tab, with the cache off, and it closes the previous ones. Return an address that is known only after preparation as a string:
  `path: '/orders/[id]'` remains the key in the file.
- KB means the response body as the server served it: on the stand this is the size of the `.br` file. Data and images do not count toward the weight, but the page waits for them all the same.
- Deferred work does not count: `prefetch` and everything that waits for idle time (`requestIdleCallback`, `onNuxtReady`), including the code of pages behind visible links —
  there is no idle time during the measurement. This is how Nuxt Icon loads the icon set for pages that have no icons, so also measure a page that has them. The measurement
  will never see a screen that does not appear without idle time. Reports (`keepalive`, `sendBeacon`) are not sent at all, and a socket
  opens but says nothing: a frame about the record of a neighbouring test would make the page read again. What a worker requests does not count either.
- Waits are counted in waves, not by the clock: everything the page has asked for is sent together, the next wave starts when the responses have arrived and the page
  has gone quiet. A busy machine does not change the number, there is no need to repeat the measurement. The exception is a request that the page itself delays with a timer of
  0.1–0.3 s: it lands sometimes in this wave, sometimes in the next.
- A request to a foreign address with a custom header is two waits: first the browser asks for permission (`OPTIONS`).
- The measurement will not see the end of a `fetch` response that never finishes, and will name it in the error: abort it in `prepare` via `context.route`. An event stream and
  audio or video do not need this.
- Chromium only: the weight and order of requests come from the DevTools protocol (`Network`, `Fetch`), WebKit and Firefox do not have it, and in them the test is skipped.

`measureFirstScreen(page, address, ready)` is the same measurement on its own, and it also works on a live address. After a rollout, from the package checkout:

```sh
bun scripts/first-screen.ts https://my-app.example.com/auth/signin input
```

As a guest, without reports to Sentry; it prints the weight, the waits and how much excess `js` and `css` arrived compared with brotli 11. On the stand the excess is 0 %, and on a
live address 20 % means that the prebuilt `.br` files do not reach the browser: the gateway or the CDN compresses on its own.

`criticalPathBudget` is the old budget: entry, `modulepreload`, blocking scripts and styles by the links in the HTML. In new code use
`firstScreenTest`: the old one does not see what the page requests on its own. It will be removed in the next major.

```ts
import { criticalPathBudget } from '@mttzzz/nuxt-stack/test/e2e'

await criticalPathBudget({ host: stack.host, path: '/auth/signin', budgets: { js: 250_000, css: 30_000 } })
```

- It does not need Playwright. Bytes are as the server served them: the entry must arrive in `br` (`compressPublicAssets`), a file in two places is counted once.
- A foreign blocking resource is an error; name an intentional one in `allow: ['https://telegram.org']`, and it is not included in the total.
