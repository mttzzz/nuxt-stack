# Page inspection

The robot finds what people notice by eye: text cut off, a button past the edge of the phone, the server refused while the screen says «ничего не найдено».
It does not need to know the project. It works in two ways, separately:

- **on its own, at the end of every e2e** — measures the page the test stopped on;
- **`nuxt-stack inspect`** — opens every page of the portal, clicks, types and corrupts server responses.

## At the end of every e2e

Nothing to do: `standTest` from `/test/e2e` measures the open page after every passed test, at its own size and at the phone width. It costs a
test tenths of a second; a page that does not answer is given 5 seconds, named in the summary, and the test still passes.

At the phone width the page itself is resized, with a finger's styles (Chromium), so the state the test reached is kept. When a resize would
show what no phone shows — an anchored popup is open (menu, list, popover, tooltip), the test drew a keyboard over the window or emulated the
sides of a turned phone — the same address is loaded anew on a phone instead, with the test's session; that copy writes nothing and reaches
nobody outside. A test that answers requests itself (`page.route`, `context.route`) is not measured on a phone then: a copy would not get its
answers.

```
Осмотр страниц в конце тестов: страниц 164, находок 21, новых 21 — .tmp/inspect/e2e.json
Тесты на них не падают, пока нет test/known-findings.json: заведите его с «{}» и впишите их через --update-snapshots
```

- Notifications and loading are legitimate at this moment: the test could have stopped in the middle of them.
- The pages measured are those open at the end of the test, and those it closed together with the context (`context.close()`). One closed with `page.close()` is not.
- A failed test is not measured: fix it first.
- With two runs in a row (`--grep @serial` separately), `.tmp/inspect/e2e.json` holds the result of the last one.

## Pictures

Beside each new cause that has an element, a crop of the screen around it: `.tmp/inspect/pictures/` (`pages/` for the walk, `e2e/` for the
tests), the path in the JSON and in the console. One per cause, not per place; a run replaces the pictures of the run before it.

## Known findings file

`test/known-findings.json` — what was found and decided not to fix. There is one for both ways.

```json
{
  "подпись усечена | /orders/[id] | div{left} > h1{title}": {
    "text": "подпись усечена: h1 «Заказ № 42, доставка завтра» — видно 160 из 247 px",
    "by": "e2e",
    "reason": "полное название — первой строкой карточки"
  }
}
```

- **No file: e2e only reports findings. With the file, a new finding fails its test.** `nuxt-stack inspect` exits with code 1 on a new
  finding even without the file.
- Create the file yourself, with `{}`, or with `nuxt-stack inspect --update`. After that, findings are added by `--update` and `playwright test --update-snapshots`. New
  entries have an empty `reason`; while there is no reason, the entry has no effect.
- The key is the rule, the page and the place in the markup, without text, numbers and ids. `*` instead of the page means any page: this is how what is recognizable without the page is recorded
  (an element with `data-testid`, a menu, a request, a pair of colors), and a shared component can be recorded this way too.
- An entry that a full run did not encounter: the run asks to remove it, and with `--update` removes it itself. A full run is all tests with no filtering and no failures, or a walk
  without `--quick` and `--only`. A run does not touch entries that are not its own (`by`).
- A caption cut with an ellipsis is no finding when the whole of it is a hover away: put a `UTooltip` with the full text on it. In a list or a card the reader has to see it on a phone too.
- Mark an element there is no point in measuring (a map, a third-party widget) with `data-inspect-ignore`.

## Portal crawl — `nuxt-stack inspect`

```ts
// test/pages.ts
import { definePages } from '@mttzzz/nuxt-stack/test/inspect'

import { seedPages } from './helpers/seed'
import stack from './stack'

export default definePages({
  stack,
  signIn: (context, email) => context.request.get(`/api/dev-login?email=${email}`),
  roles: { админ: 'admin@example.com', менеджер: 'manager@example.com' },
  seed: seedPages,
})
```

```sh
bunx nuxt-stack inspect                  # the whole portal
bunx nuxt-stack inspect --quick          # phone, phone in landscape, long data, keyboard, search
bunx nuxt-stack inspect --only /orders   # one page: a name, as the file has it (/orders/[id]), or a ready address
bunx nuxt-stack inspect --update         # write the findings into the known findings file
```

`@playwright/test` is required. Contrast and the names of buttons and fields are computed by `axe-core`: put it in `devDependencies`; without it this part is silently skipped, which
the first line of the output says.

| Field    | What goes in it                                                                                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stack`  | the test stand from `test/stack.ts`; the inspection starts it itself                                                                                                                            |
| `signIn` | signs in a clean context. Called once per role: the role's windows share the cookies and `localStorage` it left                                                                                 |
| `roles`  | whom to sign in as. The first one inspects everything, the others only open pages: on a page that a role sees, its requests must not be refused. Without roles — a portal without sign-in       |
| `seed`   | data with which the pages are not empty: at least two or three records in every list. Long names, 60 rows and empty lists the inspection makes from them itself                                 |
| `params` | addresses of pages that no link leads to: `{ '/invite/[code]': '/invite/abc' }`. A function if the id is produced by `seed`. The inspection finds the rest itself: through links and table rows |
| `ignore` | pages there is no point in inspecting: `['/start']` — a routing page that immediately redirects to another page                                                                                 |
| `theme`  | the portal's only theme. Without it the phone is inspected in the light one, the computer in the dark one                                                                                       |

- **Writes do not reach the server:** from the first click on the inspection answers them with a refusal, until the page is left: a button may send its write long
  after it was pressed. The test stand's data stays intact, anything may be clicked. Only what a page sends by `sendBeacon` or a `keepalive` request while it is
  being left gets through: the browser lets nobody stop those.
- **A page closed to a role is not that role's page:** the other roles pass by one that the gate of `definePageMeta({ ability })` refuses them, as by one that
  redirects them away. For the first role it stays a finding: it is meant to open everything.
- The browser does not go outside: a foreign address is a finding.
- **A page that writes its own defaults into its address** (`?dateFrom=…`, `?sortBy=…`) is the same page: only another path leads away from it. A page the proof
  of live data leaves out is named in its notes, «живые данные: не проверено …».
- Every step and the whole walk have a deadline. What could not be inspected is named at the end, and the exit code is then also 1. In the
  proof of live data a page waits for its turn at the rows of the stand's database: that wait is not the page's time, only the walk's.
- **The proof of live data needs a database session of its own.** Where the stand's database is behind a pooler in transaction mode, give the direct address of
  the same Postgres by `HOSTSTACK_DB_DIRECT_HOST` and `HOSTSTACK_DB_DIRECT_PORT` (in a lane, `[env]` of `lanes/lane.toml`): the proof refuses the pooler at
  once, and changes no row behind it.
- «Проверять было нечего: поиск, вкладки» — these steps found nothing to do on any page. If the portal does have a search, the inspection did not recognize it, and
  silence about it means nothing.
- A search that is not in the address is checked on the way to a card and back: a word from the first row, Enter, the row opened, «Назад». A list
  without cards is left alone.
- A refresh that fails is not expected to be named when every `useQuery` showing that read has marked it `meta: { ownFailure: true }` (a menu
  counter).
- The first inventory can be large: go through it page by page (`--only /orders`), and record what has been decided with `--update` and a reason.
- **A self-test before the site inspection.** Deliberate breakages are inserted in turn into two pages of the portal, and each one must be seen. If a rule has gone blind, the walk will not
  start and will name it: otherwise its silence would pass for a clean portal.

## What it sees

Both at the end of e2e and in the walk:

| Where               | What                                                                                                                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Place on the screen | scrolls sideways; a button past the edge or cannot be scrolled to; text cut off, spilled out of a badge, lying over other text or over the neighboring cell; words stuck together, stacked in a column; a heading gone or truncated; an icon on top of text |
| Mouse               | a button is covered, including by a sticky header; clickable only with a mouse                                                                                                                                                                              |
| Words and links     | `undefined`, `NaN`, the year 1970, a bare id, an error not in Russian; a link to nowhere; a block of the wrong theme; an endless animation of anything but `transform` and `opacity`: the browser draws it sixty times a second                             |

Only in the walk:

| Where                                                                     | What                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening                                                                   | an error screen instead of the page; a request made twice, a server refusal, a foreign address, an error in the console; a broken image; endless loading; contrast; a button, field, window without a name; a date depends on the time zone                          |
| Finger                                                                    | a button visible only under the mouse, smaller than 24 px right next to a neighboring one; pinned content ate the screen; a field under the phone keyboard                                                                                                           |
| Widths from 320 to 1920                                                   | everything about place on the screen, and a button label that breaks apart at some of the widths                                                                                                                                                                     |
| Lists, menus, tabs                                                        | did not fit, led away from the page, cannot be closed with the Escape key                                                                                                                                                                                            |
| Input                                                                     | `12.50` and `12,50` became a different number; wheel, Home and End change a number; the year replaced; typed input silently discarded; search does not search, erases what was typed, does not come back on «Назад»                                                  |
| The server returns no data                                                | response 500, a dropped connection and silence, for all requests and for each one separately: a failure passed off as emptiness, the screen says nothing or is blank, words meant for developers; the page did not come back with the connection; hammers the server |
| The server rejects a write                                                | says nothing; typed input erased; the window closed; the button keeps spinning; a double click means two requests; without a network the write went off by itself when the network returned                                                                          |
| The page is simply left open                                              | one request more often than four times a minute; a new-version notification covered a button                                                                                                                                                                         |
| Once per portal                                                           | a role opened a page and a request was refused; a failure to read the session threw the user off the page; the "not found" page is not in Russian                                                                                                                    |
| [Live data](realtime.md#what-the-inspection-finds), with `stack.realtime` | a read that names neither its tables nor a reason; a table the server reads and `meta.live` does not name; a table a live query reads and `defineTables` excuses; a changed row the tab is not told of, or does not read again                                       |

A plausible but wrong number, a third-party service's silence, and input that the form does not allow but the endpoint accepts — these it will not see.

## Summary for a program

`.tmp/inspect/pages.json` (crawl) and `.tmp/inspect/e2e.json` (tests):

```jsonc
{
  "isComplete": true, // everything was inspected; otherwise the absence of a finding means nothing
  "pages": 41,
  "failures": [], // what could not be inspected
  "causes": [
    {
      "key": "сбой: молчит | /orders | страница", // the same tomorrow
      "text": "сбой: молчит: ответ 500 — нового на экране ничего; пропало: Анна Ковалёва",
      "weight": 3, // number of places
      "look": "nuxt-stack inspect --only '/orders'",
      "picture": ".tmp/inspect/pictures/pages/1a2b3c.png", // a crop around the element; new causes with an element
      "pages": ["/orders"],
      "steps": ["сбои чтения"],
      "reason": "…", // known ones only: a new one is one that lacks it
    },
  ],
  "stale": [], // entries of the known-findings file that a full run did not encounter
  "untried": ["вкладки"], // crawl only: steps that found nothing to do
}
```

The crawl writes the file after every page: an interrupted one leaves what it managed to do, and one that never started (the self-check failed) leaves nothing.
