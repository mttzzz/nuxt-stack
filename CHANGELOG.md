# Changes

## 3.43.0

Роботу: можно

- **An app on an iPhone whose last start had no status bar keeps clear of the clock from its first frame.** Until now its head stood under the clock for 1.5 seconds, and then the page moved down. If the bar comes after all, it takes the place of that room and nothing moves on the screen; the next start then waits for the bar as before.
- At a start without the bar `viewport-fit=cover` is no longer given up: it has not brought the bar back on a real phone. After a return from the background it still is.
- The line `/robots.txt?ios-status-bar=start_…` ends with `_atonce` if the room was there before the app was drawn.
- The sign-in page does not move by some pixels when the bar comes. A place of your own counted in `vh` does so with `calc((100vh - var(--status-room, 0px)) * 0.2)` (`docs/interface.md`, «Phone and tablet»).
- **The first press on «Сохранить» is not lost when the line of an error goes from under it.** The press took the focus from the field, the field was checked again, its error line went, and the button slid away before the mouse was released: the browser made no `click` of it.
  Now it counts, once, for the button it began on. Nothing to do in a project.
- **A notice of a new version of the project's own** under the id `new-version` stays too when Escape closes a window, as the package's does since 3.42.0. On a computer it is 384 px wide whatever width the project gives its toasts.

## 3.42.0

Роботу: можно

- **The notice of a new version stays when Escape closes a window.** Any Escape, wherever it was pressed, took it away for good in that tab. It goes by its cross, by «Обновить», or by Escape with the focus in the notice itself.
- **It looks the same in every portal:** its face, its size and its width are its own, whatever theme the project has for its toasts.
- `SearchField`: a `min-h-*` that a theme gives all fields no longer makes it twice as high, with the magnifier and the cross at its lower edge.
- **A finger asks for a hint too.** A tap on what does nothing else shows its `data-hint`: a mark, a capsule of state, a locked button (`disabled`, `aria-disabled="true"`). On a phone it is the only way
  to learn why something is locked. It goes with a tap elsewhere, a scroll, another page. A button or a link that works shows nothing, nor does the `aria-label` of a bare icon.
- **In a row that opens the row wins,** known by `cursor-pointer` or by `on-select` of a `UTable`; only a locked button in it answers, and then the row stays closed.
- **`data-hint-cut="…"`** is said only while the words of the element are cut, in one line or in `line-clamp`, and may say more than they do.
- A name cut by its last pixel has its hint; a whole one in a tight line (`leading-none`), with `sr-only` words or with a mark over its edge has none any more.
- A hint keeps clear of the keyboard of the phone. A screen reader reads out a `data-hint` reached by a tap or the keyboard.
- **A tooltip layer of your own** can go: the component, its place in `app.vue`, its helper that finds the words, its tests of the delay and of Escape.
- **`data-hint-cut` keeps its name and its meaning**, nothing is renamed. It gives the words of a bare icon way only while it is cut.
- **A row with a click handler of its own** needs `cursor-pointer` while it opens, or a tap on a mark in it opens the row and shows the hint too.
- The hint stands where every `UTooltip` of the project does; above the element: `<UApp :tooltip="{ content: { side: 'top', sideOffset: 6 } }">`.
- **A test that taps** something with a `data-hint` may find its words twice while the hint stands: look by role and name.
- **A button under the tooltip of its neighbour is not silent.** Two icons one above the other, as in the filter bar: the tooltip of the upper one lies over the lower one, and a mouse that came to rest there while it was going away got no
  tooltip until it moved again, disabled button or not. It gets it now, for every `UTooltip` of the project. Nothing to do; `hints: false` turns this off too.
- **`nuxt-stack check --but fmt:check`:** the steps named run elsewhere, and files that did not travel to this machine are then no gap. So a push from a copy that lives on another machine need not compute everything at home; only the format needs the whole checkout:
  ```yaml
  pre-push:
    piped: true
    jobs:
      - run: LANE_PLACE=<machine with a full checkout> sh scripts/hook-run.sh bun run fmt:check
      - run: sh scripts/hook-run.sh bun run check --but fmt:check
  ```
  One line with `LANE_PLACE` for the whole `check` goes on working. A step of yours that reads documents goes the same way: `--but fmt:check,test:docs`.

## 3.41.0

Роботу: можно

- **The notice of a new version stands at the bottom right edge, 16 px from it, on every page of every portal, and covers what is there.** In 3.39.0 and 3.40.0 it rose above the field of a chat, a bar of tabs, the buttons of
  a form; it no longer does, and `data-pannable` means nothing any more. It is there to be seen and pressed.
  - **The package holds the place:** where the project has its toasts in the middle or lifts them (`mb-*`, `bottom-*`), that does not count while the notice stands; the other toasts
    stand with it in one stack, and go back once it is closed. So too for a notice of your own with the id `new-version`.
  - A lift of your own for this notice has no effect any more and goes with your next release; there is no need for a release of its own.
  - A test that wants a button free under the notice has to go.
  - `nuxt-stack inspect` no longer knows the finding «уведомление закрыло кнопку»: take it out of `test/known-findings.json`.
- **A bare icon says what it does.** A button or a link without words to be seen shows its `aria-label` in a tooltip under the mouse and at a step of the keyboard; nothing is
  written for it, and there is one tooltip for the whole portal, with the look and the delay of your `UTooltip`. `data-hint="…"` gives words to anything else, a block of a
  calendar or a mark in a long list. [Who speaks and who does not](docs/interface.md#a-bare-icon-says-what-it-does).
  - You may delete: a `UTooltip` around a bare icon that says the same as its `aria-label`. You have to delete: a tooltip layer of your own that serves `data-hint` or bare
    icons, or two of them take the place from each other.
  - To keep something silent: `data-hint=""` on it or around it. The whole portal: `stack: { hints: false }`.
  - A test that hovers an icon and then looks for its words by text finds them twice: look for the button by role and name.
- **One Escape closes the list or the window under a tooltip**, a plain `UTooltip` included. Before, the first press closed only the tooltip.
- **`nuxt-stack inspect`** names «значок без подсказки» and «две подсказки у значка», by a real mouse on the computer's window.
- **A long title of a page takes up to two lines on a tablet and on a phone held sideways;** it was cut at the buttons. The header is as high as before, a title that fits looks the same, and a computer with a
  mouse does not change. `truncate` or a `line-clamp-*` of yours on the title wins.
- `/migrate`: a step with `isFirst` runs before the drizzle migrations, for one that moves old rows into what the step sets up: `{ ...voiceSchema(), isFirst: true }`.

## 3.40.0

Роботу: можно

Carries 3.39.0, which was not rolled out on its own: read its section too.

- **The notice of a new version keeps its place over a map that is dragged by hand.** Every drag brought other cards under it, and it jumped after each. What lies in the pane of Vue Flow stays under it like
  what scrolls; the buttons beside the pane lift it. Another map or board: `data-pannable` on the element that is moved.
- **The totals of a `sticky` `UTable` stay at the bottom of the table under the notice,** and come out from under it together with the last row at the end of the scroll. They hung in the middle of the table.
- `SearchField` without a width of its own no longer grows by 26 px with the first letter: its neighbours stay where they are.
- **A migration no longer stops everybody while it waits for a table.** Its transactions (drizzle's, pg-boss's, those of the `voice` and `realtime` steps) give a lock up after 1.5 s and are made again for up to 3 minutes of a run; then the rollout fails naming the table and who holds it. Nothing to do in a project. A table held again and again for longer than 1.5 s now fails the rollout instead of being waited for; `migrate({ patience: false })` waits as before, `patience: { lockTimeoutMs, totalMs }` changes the numbers.
- `patiently(client, (sql) => …)` from `/migrate` gives a step of your own or `after` the same.

## 3.39.0

Роботу: можно

- **The notice «Вышла новая версия» is the package's.** A project on Nuxt UI that does not call `useNewVersion({ notify })` gets it with not a line of its own. Nothing changes for
  a project with a notice of its own until it drops it.
  - **Delete:** `notify` with its toast, the composable around it, and `isSaving: () => queryClient.isMutating() > 0`, which the package now counts itself. If nothing is left in
    `useNewVersion`, the call too.
  - **Keep:** in `useNewVersion({ … })` what the package does not see: `isSaving` for a write without a request and without a mutation, `canReload`.
  - A test that looks for the words of the old notice finds the new ones: «Закончите начатое и обновите страницу, когда будет удобно.».
  - Not wanted: `stack.version: { notice: false }`.
- **This one notice covers nothing that stands at the bottom of the window**: the field of a chat, a bar of tabs, the buttons of a form or of a window. It stands above them, and
  the last row of what scrolls comes out from under it. All other toasts have their one usual place, as before.
  - **Delete:** the lift of your own notice (`ui.root`, `data-chat-field`), and, together with `notify`, the finding «уведомление закрыло кнопку» in `test/known-findings.json`.
    While the notice is your own, it is not raised and the finding stays.
  - Lifts for other toasts (`mb-*`, `bottom-*` in `ui.toaster`) are against the rule of one place: delete them, nothing replaces them.
- **A search field of the package: `@mttzzz/nuxt-stack/search-field`.** `<SearchField v-model="search" placeholder="Имя или телефон" />` is a `UInput` with a magnifier and a cross that is there, and takes room, only with text. In a full row it gives way first, down to its hint and no further; a hint longer than its place ends with dots. Escape clears, and only the next press closes the window around it; `/` brings the focus there in any layout (`:slash="false"` switches it off); `v-model.lazy` sends on Enter or on leaving the field and keeps what is typed until then; a finger gets 40 px around the cross and no keyboard over what was opened. `size`, `variant`, `:ui` and the theme are those of `UInput` (`docs/interface.md`, «The search field»).
- **What a portal may replace with it:** a search component of its own around `UInput` with a draft, a `watch` and `@change` (`v-model.lazy`); a cross in `#trailing` with `invisible`, or with a `v-if` and `pe-*` by the text; `@keydown.esc` that clears; a listener of `/`. It is a `searchbox`, not a `textbox`: a test that finds the field by role has to change. A portal whose `/` opens something else gives the field `:slash="false"`.
- **The old recipe of the docs cut hints:** a hidden cross kept 36 px and more of the field. Where you stay with `UInput` or `UInputMenu`, add `:ui="{ base: 'placeholder-shown:pe-2.5' }"`; not where the slot always shows something. `docs/interface.md` has a section on a full row: who gives way, and how.
- **`nuxt-stack inspect` has a new finding, «подсказка обрезана»:** the hint of an empty field does not fit between its paddings. It is looked for at every width, and in every window a button opens, the search of the portal (Ctrl+K) included. Not at the end of every e2e test: no suite turns red by it.
- The guard `listSearch` lets `v-model.lazy` on a list's search be, if the field is `SearchField`.
- `/voice`: the searches of «Сообщения людей» and of the window «Сделано в обновлении» are this field: a cross, Escape and `/`. Chromium no longer draws a cross of its own in the first one.
- **An app on an iPhone that starts without its status bar no longer lies under the clock.** A real phone has shown that giving up `viewport-fit=cover` does not bring the bar back at a start. Now the page remembers the height of the bar and the inset at the bottom from a start that was in order, and makes that room itself: 1.5 seconds after such a start, and half a second after a bar lost in the background does not come back. The shell, windows, notices and a page without a shell keep clear of the clock, and the page has nothing to be dragged by. The room is given back as soon as the bar comes. Until there was such a start the usual sizes are taken: 47 and 34 px, 20 and 0 on a phone with a button.
- The line `/robots.txt?ios-status-bar=…` has one number more at its end, the room the page made, px. A start in order leaves a line too, once until the app is closed: `ok_<ms until the bar was there>_<bar>_<bottom inset>`, with `_seen` if it was there before the page looked. A person who leaves before the last look sends it on leaving, with its own time.
- Your own elements pinned to the top of an installed app stand on `--view-top`; a page of your own with `min-height: 100svh` in CSS takes `var(--status-room, 0px)` off (`docs/interface.md`, «Phone and tablet»).
- **A window of your own content (`#content` of a `UModal`, no body of ours) scrolls** over the on-screen keyboard and on a low screen: what did not fit was cut, its buttons with it.
- **A small iPhone in Safari no longer leaves a blank strip over the keys:** the field is brought into view at once, before the phone moves the page after it.
- `nuxt-stack inspect --ios`: no question of the system lies over the page while it is measured.
- **Only a deployed server writes to Telegram, whatever token it has.** Until now a production build tried out in a development copy or on a test stand
  with a real token in its environment wrote to real chats. Now every sender asks for the sign only production has: Kubernetes without the marks of a
  lane and of a test stand, or `SENTRY_DISABLED=0` outside Kubernetes. Without it `createTelegram().send` answers `skipped`, `send` of `/telegram/link`
  answers `none`, the trial message of the profile is answered «Telegram здесь не настроен», and `callBotApi` throws `BotApiError` with
  `code: 'NOT_DEPLOYED'` before any request. Methods that read (`get…`, except `getUpdates`) still work. One log line per process.
- **A server that is not deployed sends mail only to a mail server beside it** (`createMailer`): loopback, a private address, a name of one word such as
  `mailpit`, or one ending in `.svc`, `.local`, `.internal`, `.localhost`, `.test`, `.invalid`. With any other host `send` throws before it connects. Mail catchers go on
  receiving; production is unchanged.
- What to do:
  - Production outside Kubernetes that sends Telegram or mail must have `SENTRY_DISABLED=0`. In Kubernetes there is nothing to do.
  - Unit tests that put their own function in place of `fetch` (`spyOn`, `vi.stubGlobal`, an assignment) need no change. A test that reached Telegram
    without a fake is refused now.
  - A development copy whose mail settings name a real server: its letters, sign-in codes included, no longer leave. Put a mail catcher beside it,
    or sign in the way the project has for development.
  - A switch of your own that lets a development copy write to real chats no longer does anything: delete it.
  - Code that tells the failures of `callBotApi` apart may treat `code: 'NOT_DEPLOYED'` as «nothing was sent, and a retry will not help».
- `isDeployed()` from `/server/deployed` is that sign, for senders of your own.
- `nuxt-stack inspect --ios`: the button of a window is looked for right before it is pressed; on a page that was still growing its window could open out of
  sight and be told as a finding.

## 3.38.0

Роботу: можно

- **The first screen is lighter: 1.4 KB of JS less on a sign-in page, 1.8 KB on a page of the portal, 2.0 KB on one with a table; 0.2 KB of CSS less everywhere** (brotli, measured on a made-up portal against 3.37.1). Of the JS that 3.36.0-3.37.1 had added to a page with a table, four fifths are gone; of the CSS one sixth, the rest is what a finger and a low screen need. The numbers of `firstScreenTest` move by less than its 4 KB.
- **The code that keeps the page above the on-screen keyboard comes only to a touch screen, beside the page.** A computer does not ask for it at all. A phone gets it as one more file of 2.2 KB at the start, which nothing waits for: 0.8 KB more in all than before; if it does not come, the next field asks for it again. A browser test of your own that fakes the keyboard through `visualViewport` needs `hasTouch: true`, and has to wait for the network to go quiet (`networkidle`) after opening the page.
- The areas a finger presses around buttons and the icons-only header of a phone are rules of their own (`nuxt-stack-press`, `nuxt-stack-press-row`, `nuxt-stack-press-header`, `nuxt-stack-icons-only`) instead of long arbitrary classes. A test that looked for those classes has to change; `:ui` and `app.config.ts` work as before.
- The styles of `DataTable` are no longer `scoped`; its elements have no `data-v-…` attribute.
- **«Страница не загрузилась» tries again by itself** when the network is back or the tab is on the screen again: at most once in 15 seconds, and only if the server answers, so the screen never gives way to the browser's own error page. The button works as before and does not wait. Where `sessionStorage` is forbidden there is one such try. A failure after it is not reported again; in the log of requests such a load has `?sdg-retry=back`.
- `nuxt-stack inspect`: «сбой: пустой экран» no longer names a loading screen whose words are brought by a CSS animation with a delay. A screen that stays empty for the whole minute is found as before.
- **The loading screen is seen while the app's CSS hangs.** Until now the page stayed blank for as long as a stylesheet did not come. Now the screen appears after two seconds, and the app still starts only with its styles. A template of the project's own (`app/spa-loading-template.html`) is not shown earlier than before.
- **A card at the bottom of a page on a low screen is no longer squeezed** (`UCard`, `UAlert` in the body of a panel): what did not fit was cut, its last button with it, and there was nothing to scroll. One with a scroller inside shrinks as before, and a `shrink-*` or `flex-1` of yours wins.
- **An app on the Home Screen of a site without a manifest is known as an app:** the strip under the clock, the rubber page and the cures of the keyboard's height did not work there.
- **A page that scrolls itself** (sign-in, a public form: no shell) **no longer scrolls the field back under the keyboard** on an iPhone.
- `nuxt-stack inspect --ios`: walks a page as the role that may see it, opens an app again that stays white, saves nothing while a device looks, and has fewer false alarms (a form's words about an empty field, a page that scrolls itself, a sheet under the header).
- **The words that scroll under a pinned column of a `UTable` are no longer read through it:** its cells have the ground of the page (`ui.table.variants.pinned`); Nuxt UI's own is translucent. A `bg-default` of yours for that may go. A table on another ground (`bg-elevated`) gives the pinned cells its own. `DataTable` had it already.

## 3.37.1

Роботу: можно

- **An app on an iPhone is no longer taken for one that has lost its status bar while it starts** (since 3.33.1). Every start takes the whole screen for a moment, without a single inset; where
  that moment was long, the edges were given up at once and the bar at the bottom of the screen was counted as 0 for as long as the app was open. Now only a page that has had its status bar
  can lose it, or one that has waited five seconds for it, and nothing is held of an inset that is 0. The line in the log of requests says more and comes twice (`docs/interface.md`).
- **The sign-in form drawn by the server (`stack.openPages: { …: 'form' }`) keeps no focus on a finger's screen either.** 3.37.0 took it away only where the app draws the form. It is let go when the app starts, unless the person has pressed something by then; on a computer what is typed before the start reaches the field as before.
- `[NUXT_E1012]` is not reported from the browser: Nuxt says it of a crawler that got no error page, and the error itself comes by `app:error` as before.

## 3.37.0

Роботу: можно

- **`nuxt-stack inspect --ios`: the walk over the pages in the simulator of iOS on a Mac.** It opens the pages of `test/pages.ts` on five devices, from the smallest iPhone to the largest iPad, in Safari and as an app from the Home Screen, upright and sideways, with a finger and the real keyboard, and finds what Chromium never shows: a field, its button or a window under the keyboard, a header that has left the screen, something under the notch or the bar at the bottom, a page that can be dragged, stays zoomed or does not come back after a turn. One portal takes about five minutes. The Mac is given by `NUXT_STACK_IOS_*` (`docs/inspect.md`, «On iPhones and iPads»); without one the command says so and ends with code 2. Nothing changes for a project that does not run it; its findings go into the same `test/known-findings.json`.
- **A popover with a field opened under the keyboard in an app on an iPhone that had been turned.** The phone then counts only the bar above the keys as covered. The shell and the windows already stood by the package's number; now popovers and lists do too, for as long as the phone's own number is wrong.
- **A small phone turned while something is typed left the field under the keys.** It is scrolled into the part that is seen once the numbers have settled; a field that is seen does not move, and what the person scrolls after that is theirs.
- **An iPad turned while something is typed in an installed app no longer leaves a blank strip over the keyboard, up to half of the page.** After the turn the iPad takes
  the keyboard off the visible height twice; the height it said a moment before now holds, for popovers and lists too.
- **On a finger's screen nothing puts the focus into a field by itself:** the sign-in page, «Add a filter», the lists of filters and the archive of updates open without the keyboard over them. A window that is opened for its one field still takes the focus, and so does a tablet with a keyboard. Nothing to do in a project; a page of its own that focuses a field on opening asks the same: `(pointer: coarse)` without `(any-pointer: fine)`.
- `nuxt-stack inspect`: «просвет над шапкой» no longer names a pinned head that has not reached its place yet.
- **A small button that stands alone at the end of a row takes a press of 40 px around it under a finger**, in any last column with `id: 'actions'`: a miss opened the row. It looks as before. For two and more there is `actionsColumn(n)`.
- **A `USwitch` takes a press of 40 px under a finger**, it looks as before. An `::after` of your own for that may go.

## 3.36.0

Роботу: можно

- **A phone on its side has room for the work.** The header of a page is 44 px high there instead of 64, and it goes away while something is typed on the page; it is back with the keyboard gone. Windows have a lower head and foot, and the line under their title gives its place to the field. The menu scrolls whole, its foot at the end. A tablet is not touched. Tailwind has the variant `short:` for such a screen: remove a `@custom-variant short` of your own.
- **A wide window no longer goes under the camera of a turned phone**, whatever its `max-w-*`.
- **A finger presses 40 px:** entries of menus and lists are as high as that; buttons of headers and toolbars, tabs, crosses and the button of the menu look as before and take a press around them. With a mouse, on a laptop with a touch screen too, nothing changes. A `py-*` of your own wins, `[--press:0px]` on a container takes it back.
- **Filter bar under a finger:** «Добавить фильтр» and «Сбросить все фильтры» stand in a row, 40 px each, the cross is there only with something to reset, and the chips are swiped, without arrows. A browser test on a touch screen that looks for the disabled cross has to change.
- **A table wider than its place says so.** A soft shade stands at the edge that hides columns, on the right and, after a scroll, on the left. A table that fits is the same to the pixel.
- **The buttons of a row no longer hide past the edge.** In `DataTable` a last column with `id: 'actions'` stays at the right while the others scroll sideways, on phones, tablets and in a narrow window. Where it takes more than 40 % of the table it scrolls with the others, as before. `:column-pinning="{}"` switches it off, `{ right: ['total'] }` pins another column. A test of the project that clicks something near the right edge of a narrow table may have to scroll first: the pinned column lies over it.
- `/tables`: **`actionsColumn(2)`**, the column for two icon buttons: 32 px each under a mouse, 40 px under a finger, with a gap between them. Take it instead of `{ id: 'actions', header: '', meta: { width: … } }` and put the buttons into the cell without a `<div>` around them (`docs/tables.md`).
- **A row of tabs that goes on past its edge fades there.** The chosen tab is brought clear of the fade, in Chrome too when it is chosen later.
- On a phone on its side a table under something tall (an upload area) keeps two rows, if the box around it scrolls. If yours does not, give it `max-lg:landscape:overflow-y-auto`.
- **A large tablet held upright (from 1024 px, a finger) begins with the side menu as icons.** Who opens it keeps it open, and a menu collapsed on a computer stays as it was.

## 3.35.1

Роботу: можно

- **`/sidebar/person` with something in `#end` is one plate under the mouse** and on the page it leads to: the ground of the link ended where the slot began, two plates of different height side by side. What stands in the slot lights by itself; it needs no margin, the line keeps 4 px at its end. On a visit the plate is amber and stays inside the ring of the block, collapsed too.
- `/sidebar/person` says `aria-current="page"` on the page it leads to: the mark was one for the eye alone. The recipe in `docs/interface.md` no longer gives the footer `p-2`: beside a body with Nuxt UI's own padding the picture stood 8 px left of the icons. If you took it from there, give the footer the padding of your body.
- **An «enter as» visit always has a way out.** When the administrator had signed out on another device meanwhile, Better Auth answered the way back with a 500 for ever. With `portal()` such a visit now ends with a 401, and `/sidebar/person` reads the session again, so that `ended` of `watchSession` leads to the sign-in page. A workaround of your own may go. Without `portal()`: `endLostVisit` in `hooks.before` (`docs/sign-in.md`).
- `/sidebar/person`: an e-mail that is the name in other letters («Anna@…» and «anna@…») is no longer said twice.
- `authCall` of `/sign-in` no longer brings the state of the sign-in form into the file that calls it, about 1 KB of a first screen.

## 3.35.0

Роботу: можно

- **The person at the bottom of the sidebar is a part of the package: `/sidebar/person`.** The picture, the name and the e-mail, leading to `/profile`, without a menu. On an «enter as» visit the same place says «Вы смотрите как …» and leads back. Put it into the footer of your sidebar instead of your own line or menu, and remove your button that ends a visit (`docs/interface.md`, «The person at the bottom of the sidebar»). Without a profile page «Выйти» stands beside the name; `#end` is a place for something of your own at the end of the line. Nothing changes until you do.
- A person's picture (`/avatars/person`) has its styles in a project without `stack.avatars` too: the initials were grey there instead of white.
- `/jobs`: **`jobs.wake(queue)`**, to be called once a transaction has committed in which a job was sent (`{ db: fromDrizzle(tx, sql) }`): the consumers of this process take it at once. `send` cannot do it there, the job is not visible yet, so such queues lived by a short `pollingIntervalSeconds`, which asks the database day and night. With `wake` leave the interval at its 5 s or more.
- Live data: where no socket gets through, the tab takes `http_stream` alone. `sse` is gone: it put the pass into the address, and logs keep addresses. `centrifugo.json` has it switched off, and a route `/connection/sse` may go.
- Source maps: a site without scripts (`features.noScripts`) no longer has the build warn that the maps are not uploaded: those of the server are all it has.
- `nuxt-stack compare`: a `<meta … data-runtime>` is left out on both sides. For a tag the server writes only where the pod has something the stand has not: a variable, a state of the database (`docs/release.md`). The rollout that adds the mark is still red once.

## 3.34.0

Роботу: можно

- **The browser reports its errors without the Sentry SDK.** The package has a reporter of its own in the first file of the page: every page load carries about 32 KB (brotli) of code less, the first screen about 2.5 KB more, and there is no moment any more when the SDK has not arrived yet. **Remove `@sentry/vue` from `package.json`** (`@sentry/bun`, `@sentry/core` and `@sentry/vite-plugin` stay); if it is left, the build goes on as before. What arrives is as before: errors nobody caught, rejected promises, errors of components, the console, the logger, causes, breadcrumbs, the cutting out of secrets; `createLogger` and all options of `stack.sentry` stay, none has lost its sense. If page code imports `@sentry/vue` or `@sentry/browser` directly, it gets a client that is not started: use the logger.
- Gone from the browser: Release Health, that is the sessions and the "crash free" share of a release. If an alert is built on it, delete the alert.
- An error of a component carries the component's name and the place Vue names (`contexts.vue`). An error printed by a library and reported by the logger as well arrives as the logger tells it, with the tag. A thrown object with a getter that throws is now shown by its keys; the event used to be about the reporter itself.
- **The count of events in an issue falls:** a tab tells the same fault once in ten minutes (a poll that fails all night: some 60 events). The SDK left out only an exact repeat of the event before, so a table with two broken cells sent dozens. An alert like "more than N events an hour" may need a lower N. A fault that differs in its cause, its caller, the address of the failed request or the words of the logger is another one and is told at once.
- A page sends a hundred events an hour at most. The tunnel passes on the pause a store asks for (`429`, `Retry-After`, `X-Sentry-Rate-Limits`), and the tab is silent for so long.
- One huge line in the log no longer costs the tab its later errors: its breadcrumb used to make every next event too large, and the tunnel answered 413. `?token=` and the like in an address are cut out of the arguments of the logger (`extra`) too.
- Where the reporter itself fails on an error, an event with the text of that error arrives all the same; `extra.reporter` tells what has failed.
- An issue of a bare `console.warn('text')` or `console.error('text')` without an error may open once more: its stack had four frames of the SDK at the end, they are gone. The others keep their type, text, frames and fingerprint.
- **Source maps are uploaded in one way.** Without `SENTRY_DEFERRED_UPLOAD_FILE` the same uploader works and the build waits for it, five minutes at most; so `SENTRY_UPLOAD_TARGETS` works in a build inside Docker too. A failure is a warning, never a red build.
- **The files of the browser carry nothing for the source maps**, 7 to 13 KB a page less, and are the same bytes with `SENTRY_AUTH_TOKEN` and without. The id of a map is made of the file's name, by the uploader and by the tunnel; events of tabs of an older build find their maps as before. A tab of this version answered by a pod of a former one (a rollback, some seconds of the first rollout) leaves its errors without lines of the source: the tunnel of this version is what adds the ids. If the project sets the names of the files itself (`entryFileNames`, `chunkFileNames`), keep `[hash]` in them. The first rollout changes the names of all browser files; `nuxt-stack compare` shows them once as changed, and needs no `SENTRY_AUTH_TOKEN=none` in the build any more.
- Live data where sockets are blocked: the connection by an HTTP stream or SSE no longer breaks at every ping, some ten seconds apart. Messages came in snatches.
- `accessTable`: a write that a request makes after its answer (a goodbye to a chat that is noted down) and that lands in the middle of the clean-up is taken back too. It could leave a planted row in the stand's database.

## 3.33.1

Роботу: можно

- **An app installed on an iPhone no longer scrolls as a whole and is not blurred at the top after a sleep.** iOS sometimes brings it back without its status bar: the page went under the clock and got one bar too tall. The package puts it back by itself within half a second. A finger on the header or on an empty place does not drag the page any more, on iPad too. Nothing to change; an element at the edge of the screen takes `--safe-*`, not `env(safe-area-inset-*)`.
- An SQL text over several lines no longer puts false frames into the event of an error of the server: `at time zone 'UTC'` in it was taken for a line of the stack.

## 3.33.0

Роботу: можно

- **The store of errors is changed by a variable of the pod.** `SENTRY_DSN=http://<key>@errors.example.com:8080/1` and a restart: the events of the server and, through the tunnel, of the browser go there, also from tabs that are open already. Without it they go to `stack.sentry.dsn` of the build, as before. A value that is no DSN is named in the log, and the DSN of the build stays. **Look whether your pods have `SENTRY_DSN` from old times: it was ignored and now decides.**
- The tunnel of the browser's reports authorizes itself (`X-Sentry-Auth`) with the key of that DSN: a store that does not read the key from the envelope answered 401. It waits for the store five seconds at most, a silent one used to hold the request.
- **An error of the server is shown by the line of its source.** With `SENTRY_AUTH_TOKEN` in the build its maps are uploaded beside the browser's, for the code before the application too; they are never in `.output`. The build of a large project takes up to a fifth longer and up to a fifth more memory at its peak; a chunk of the server is 340 bytes heavier. Without the token nothing changes. In `.log` the deferred upload has a line for the browser and one for the server; `.exit` comes after the server's, let the rollout wait for it before it replaces the pods.
- `SENTRY_UPLOAD_TARGETS=https://errors.example.com my-org ERRORS_TOKEN` in the build, without quotes in the value: the same maps go to more stores, with the deferred upload only. The third word is the NAME of the variable with the token. One that refuses or is silent for a minute is named in `.log` and leaves `.exit` as it is.
- Maps uploaded inside the build (without `SENTRY_DEFERRED_UPLOAD_FILE`) were one line off for the chunks Nuxt marks with a comment at the very end, the first file among them: errors of the browser pointed to a neighbouring line.
- `isUniqueViolation`, `isForeignKeyViolation` and `isUnstorableText` know the errors of `Bun.SQL` too (SQLSTATE is in `errno` there); they answered `false`.
- `stack.server.bodyLimitsMb`: `*` in an address stands for one whole segment, `'/api/files/*/content': 512`, for an endpoint with an id in its path. An exact address goes before a pattern, of two patterns the first written.

## 3.32.1

Роботу: можно

- **A value Postgres quotes in its refusal no longer gets into the log and Sentry.** `invalid input syntax for type integer: "…"`, `value "…" is out of range`, the piece of a broken JSON in `detail` and `where`: with `[Filtered]` in place of the value, whichever way the error is handed to the logger, the console or Sentry. The sentence and the code stay, and so does what is the cause itself (`""`, `"undefined"`, `"[object Object]"`). Nothing to change.
- `rootCauseMessage` gives such a message without the value, so a job stores its reason without it, a flow too. If the project compares that text with a value in it (`=== 'invalid input syntax for type integer: "abc"'`), compare the SQLSTATE.
- Where a Postgres error has lost its object (`{ error: error.message }`), the known sentences are cut by their words. A quoted word later on the same line is cut together with the value: Postgres does not escape quotes, so the end of the value cannot be seen.
- `/checks`: a question that Postgres refused because of a value is answered with the sentence, `invalid input syntax for type integer: "[Filtered]"`, instead of `отказ базы 22P02`. A check that is broken so today says it once more.
- Live data: a pod that finds nothing new asks the database a short question instead of the whole one. Postgres spends about a third of the processor time on it (0.55 ms against 1.9 on a stand), four times a second in every pod. Nothing to change.

## 3.32.0

Роботу: можно

- `createPostgresClient`: a statement of drizzle goes to the database in one round trip instead of two, from the second time the process sends its text (a request of six statements in a transaction and outside of it: 9 trips instead of 14). Nothing to change; no prepared statements, the stored and read values are the same but for the two moments named below. Two trips stay where a value is an array, a bare `Date` or a string that JSON would accept (`'12.50'`), and for the client's own tagged statements. Two moments after a migration under a running pod: a text column that has become `jsonb` refuses the first write of a text that is not JSON with `22P02`, the next one is right; and a bare number of six or eight digits (`20260102`) written by the old code to a column that was an `int` and is a date now is read as that date, once, instead of as milliseconds.
- `createPostgresClient` sends one statement at a time on a connection (`max_pipeline: 1`), the others wait in the pool. Statements with numbers alone used to go up to a hundred ahead, and with one round trip all would: a write could be stored after its caller was told `QUERY_TIMEOUT`, and a quick statement could wait for a report on the same connection. More than `max` statements of a pod at the same moment, all of them with numbers alone, are slower for it (50 at once, 1 ms to the database: 6 ms instead of 1.4); up to `max` nothing changes.
- **`/realtime/changes`: a child row of `watchOf` whose owner is not known is told to everybody without its id.** The message to `all` named the row, so every open tab learned the id of a record that may be somebody else's. Where a page asks for one record by such an id it is now read again for any of them. New: `{ unowned: 'nobody' }` in the options of `watchOf`, for rows no page shows before they have an owner.

## 3.31.0

Роботу: можно

- `/realtime/changes`: `watchOf(files, { claimId: claim, draftId: draft }, options)` for a row that belongs to one of several owners: the first key that is set decides, and a row handed from one to the other tells both. `watchOf` with one key is as before, and no function in a database is written again. While the pods of a rollout differ in their list, the changes of such a table are told to everybody.
- A tab closed or left while its live connection is still being made writes no «WebSocket is closed before the connection is established» into the console any more. A person lost nothing; a browser test that reads the console went red now and then.
- `nuxt-stack inspect`: the proof of live data of a page no longer spends the page's three minutes waiting for its turn at the rows of the stand's database (other tabs, another inspection); a portal with many pages or a busy machine could end with «не кончилось за 180 с» though nothing was wrong. The wait ends with the walk's deadline, and says so. A page that has run out of time is stopped: its tab is closed, it touches no more rows and holds no turn while the next ones are proven.
- `accessTable`: when what it has written cannot be taken back out of the stand's database, the failure says so and how to make the database anew; before, only the database's own error was shown, and every next run was red with errors about rows left behind.
- `nuxt-stack check --retry`: where the second try is red too, `fails` names only the tests that have not passed the second time either, and `flaky` the others. It used to keep the list of the first try, so a program that knows one of the reds took a lucky test beside it for another trouble.

## 3.30.0

Роботу: можно

- `/jobs`: `concurrency`, `burst` and `groupConcurrency` in the options of `jobs.work`, `FinalJobError` for a failure that a repeat will not cure, `createdOn` in what the handler gets. Without them everything is as before: one job at a time.
- `/realtime/gate/caller`: `callGate` and `gateFromEnv`, for a server that asks for passes and publishes on behalf of people who are not its own (`docs/realtime-bare.md`).
- `/jobs`: a schedule taken out of the registry together with its queue leaves no tick behind. The last one had no consumer any more, lay in the queue as long as the queue keeps jobs, and looked like one that is stuck. A minute after the start the bus deletes the ticks waiting there; a job with any other body stays.
- `nuxt-stack check --full` begins on a test server of its own (the build is kept). Run twice in a row, the second one met the server of the first, which lives on for some seconds, and what it remembered: a limit of ten sign-in codes an hour was used up, and the tests of the sign-in were red.
- `nuxt-stack check`: `notRun` names the commands of a suite that a red one before them has kept from running (`test:e2e: playwright test --grep @serial` of `a && b`). It used to be empty.
- The gate and Centrifugo of a test stand start on ports nobody else is given, and on others if one is taken at the last moment. A stand used to fail now and then with «address already in use», or to take a neighbour's program for its own.

## 3.29.0

Роботу: можно

- **A page pays 1.4 KB (brotli) for live messages, the sign-in page of a guest included;** it was 7-11 KB. `provideRealtime` keeps what has to be there from the first moment, all the
  rest comes in one file with the SDK, after the first screen and only for a signed-in person. Nothing to change. `firstScreenTest` is red for the
  lighter pages: whoever raises the version by hand accepts them (`ACCEPT_FIRST_SCREEN=1`).
- **`useRealtimeState()` tells «not yet» from «not here»:** `{ is: 'off', isStarting: true }` from the opening to the first connection or a refusal, ten seconds of the first attempt at most. A mark for «no live messages» is drawn
  from `is === 'off' && !isStarting`. `is` itself is as before.
- The file of the live messages that did not come (a rollout, a lost network) no longer has the tab reloaded: it is asked for again every half a minute.
- A write that left in the same task as a live read no longer carries its mark (`x-realtime-read`) or its state.
- `useUnread` follows the session: called before the sign-in, it shared one number with everybody signed out in the browser.
- The session is asked for once, not twice, when the pass is answered before it, or when the server has closed the connections of the person.
- **Blocked or signed out while the tab was asking for its pass, a person leaves the page:** the refusal (401, 403) has the tab ask who he is, and once more two seconds later. He used to
  stay, without live messages, until the next request of the page.
- **A `UPopover` higher than the window scrolls** (a month with buttons under it on a phone held sideways): its content is no higher than the room the window leaves. A list in it with its own `overflow-y-auto` shrinks instead, one scroll bar (`docs/defaults.md`). A list under a heading in a plain `div` gets the popover's bar beside its own: make that `div` `flex flex-col`. The content's scroll box cuts the focus ring of an element touching its edge and, with `relative` on the content, the arrow. Remove your own `max-h-…available-height… overflow-y-auto` from `ui.popover`.
- **Answers of a model go over the common connection** (`stream/<id>`): `realtime.stream(id, data, { key, seq, patience })` tells the position of exactly that frame, or that it was `lost`, `off` or
  `refused`; `realtime.streamPass(person, id)` and `joinStream(id, { since, getToken, joined, frame, left })` in the tab. History of 500 frames for 10 minutes, frames up to 256 KB. A tab that follows
  one stays connected out of sight, two hours at most ([docs](docs/realtime.md#the-answer-of-a-model-streams)).
- Who runs the gate: **`centrifugo.json` has changed** (the namespace `stream`, `recovery_max_publication_limit`, `queue_max_size`), a restart closes everybody's connections once. Only portals named in
  `GATE_STREAMS=my-app:16` have streams. Order: Centrifugo, the gate, the portal. Metrics: `realtime_gate_streams_bytes`, `realtime_gate_given_up_total`; the dashboard is to be written anew.
- A test of the package names every function that iOS 16.4 has not in what a tab loads (`test/package/old-browsers.test.ts`).
- The gate holds at most 6 MiB of long bodies of a portal at one moment, and 12 of all: above it 429.
- The gate: `move` into a circle that a tab of the person has joined already (one quick to come back with the new pass) no longer closes his connections: they came back by themselves with one more pass and one more read.
- `nuxt-stack inspect`: the proof of live data no longer takes minutes a page, or never ends, where the database of the stand is behind a pooler in
  transaction mode. The proof holds locks of a session, and behind such a pooler they stayed stuck. Give the direct address of the same Postgres by
  `HOSTSTACK_DB_DIRECT_HOST` and `HOSTSTACK_DB_DIRECT_PORT` (in a lane, `[env]` of `lanes/lane.toml`): without them the proof refuses at once and names
  both. `stack.directUrl` of `/test/stack` is that address.
- `nuxt-stack inspect`: a page that writes its own defaults into its address is no longer taken for one that has led the person away. The proof of
  live data passed such pages over without a word, the check of roles did not look at them, and a dialog whose state stood in the address was not
  inspected; a list or a refused write that only changed the query was reported as leading away. The notes now name each page the proof leaves out.
  New findings may appear on such pages.
- `nuxt-stack inspect`: a dialog that loads what it shows is no longer reported as «вечная загрузка»: it was measured the moment it opened. A
  placeholder in a dialog now has the time a page is given; one that stays is still found.
- `docs/interface.md`: how one panel lets its header scroll away on a phone held sideways (not a default), and `UInput` not noticing a `#trailing` slot that appears later.

## 3.28.1

Роботу: можно

- **«Вернуться к себе» no longer ends on the sign-in page now and then** in a portal with live messages (since 3.26.0): the tab heard that the visit had ended before the
  answer with the administrator's own cookie had come, asked who it was with the former one, and the late answer erased the new. `/get-session` of `portal()` takes no session cookie
  away any more. Whoever builds `betterAuth` without `portal()`: `docs/sign-in.md`, «takes no session cookie away».
- `docs/realtime.md`: how to write e2e tests in a portal with live messages, and what tabs opened before a former socket has gone will see.

## 3.28.0

Роботу: можно, кроме тех, у кого `rewritten` — запись об удалении по возрасту стала лишней, гард просит её убрать

What the first portals with live data have asked for. A portal without `stack.realtime` gets the last section.

**Lists and queries**

- **Lists of `/tables` are live:** `useList({ …, live: ['claims', 'partners'], every: 5 })`, the same for `useInfiniteRows`. `live` has the words of `meta.live`, or is a
  getter when `days` follow a filter. A changed row reads the loaded ones anew: rows deep in the list keep their places, new ones wait under «Новых: 1». Order, pauses, losses, a
  hidden tab and changed rights are those of a live query (`docs/tables.md`, «Live rows»). Take away your own `refreshHead` on an event, or a query that only calls it: with
  both a change is read twice.
- **A number seen on a hidden tab:** `meta: { live: ['messages'], isSeenHidden: true }` has the query read out of sight too, by the tab that keeps the connection. For the
  number in the title (`useUnread`); without it that number stood still while nobody looked at the portal, which is when it is needed.
- **An answer that changes by the clock says how long it holds:** `meta: { live: ['tasks'], until: (data: Day) => data.endsAt }`, a date, ms or an ISO string. «Today», «overdue»,
  «left» are read again within some five seconds after that moment, by the clock of the server; a tab that has slept through it reads on return. In place of `refetchInterval`.
- **An answer also made of something outside the database** (a bank, another program): `outside: 'why'` beside `live`. The tables are heard, and the project's own `staleTime` and
  `refetchOnReturn` hold.
- **One's own write is seen without a connection:** after a `useMutation` that has succeeded while the connection is off or on its way back, everything live on the screen is read
  again. A table of your own «after this write read these» may go.

**Whom a change is told**

- **A child row tells whom its parent tells:** `watchOf(clients, 'designerId', designer)` in `defineTables`, for a table that does not hold the partner or the person itself
  (`/realtime/changes`). `designer` is the `watch` of the owner's table. Handed to another owner the row tells both; with an empty key, or when the owner is gone, everybody
  hears; the messages name the row's own id. A page that chooses by a column of the owner names both tables (`docs/realtime.md`, «What a change says»). Of an owner's table that belongs to
  another role the step `realtimeSchema` asks for `grant select` on the named columns.
- **A right taken away while a tab is connecting is heard of:** after `realtime.end` or `move` between the reading of the rights and the joining, the tab kept its old buttons, and
  could stay in a circle taken away. An ordinary page asks for nothing more. The gate has to be of this version too; with a former one everything is as before, in either order of rollout.
- **A session that is not in a cookie:** `provideRealtime(handlers, { headers: () => ({ authorization: … }) })`, beside every request for a pass, asked anew each time.

**Checks**

- **The guard `liveQueries` finds a `useList(` or `useInfiniteRows(` without `live`** in a portal with `stack.realtime`: name the tables of the endpoint, or a reason. A wrapper that spreads its
  options into the list is passed over. **And a `meta` written over spread options,** `useQuery({ ...countsQuery(), meta: { ownFailure: true } })`: it took `live` away in silence.
- The guard `liveTables` no longer takes an erasure by age for a rewrite: a `delete` bounded by `lt`, `lte`, `gt`, `gte` or `between` beside an `insert` of a new row. An entry in `rewritten` that has
  become needless is named: remove it. It knows `watchOf`, and a `watch` that stands in a `const` above the list.
- **`accessTable` no longer meets the server of live messages:** it leaves alone what the server remembers of its reading. Such a run fell with `reader_pkey`, now and then or every time.
- The inspection judges lists as queries: «чтение не живое», «таблица не названа в live», «страница не узнаёт об изменении»; and it names a page that wakes itself, whose `GET`
  writes a table named in its own `live`. New findings are possible.
- The test stand leads a tab to Centrifugo by `http_stream`, `sse` and `emulation` too, where a test has cut the socket: it answered with a page of the project, an error in the console.

**The server of live messages**

- **A pooler, a primary or a gate that is being replaced is no alarm:** what is lost in the first minute is `info` in the log, a longer break is `warn` as before.
- **Live messages for whoever has nothing of the package installed** — `docs/realtime-bare.md`: every call of `/v1`, a PHP class, a client for a page of another site, a browser extension, a
  program, and the move from a Pusher server. `ping_interval` under 30 s keeps the worker of an extension awake.
- `/v1/token` of the gate takes `readMs` and `since` and then answers with `at` and `isStale`; without them its answer is the former one. The metric `realtime_told_everybody_total` has a
  reason more, `owner`; an older gate leaves that number out.

**For everybody**

- **A number being typed is no longer lost** when the same field is changed by somebody else meanwhile: `UInputNumber` gives its number to `useEditForm` only when the person leaves the field. What he
  types stays, and then the new value is shown below the field as with any other.
- `nuxt-stack inspect`, «мелкая цель»: counts what really takes the press, an `::after` around a small button included. The cross of a notice (20 px, with 40 px for a finger) is no longer reported.
- With `stack.realtime` the connection also waits for the first answer of a list, as it does for a query: it does not compete with the first screen.
- Docs: what `end` in the hook of sessions must pass over, a window that must read at every opening, a query with a sentence, a page that opens (`docs/realtime.md`).

## 3.27.0

Роботу: можно

- **A portal with `@nuxtjs/i18n` hears the package in the language of its page: English, Russian or Spanish.** Refusals, the strip about a failed read, sign-in and its letter,
  `/access`, tables with their filters, lists, forms, uploads, `/people`, the top of the sidebar, the page that did not open and the screens before the app starts; days, numbers, the
  calendar and number fields too. Profile, avatars, Telegram and voice still speak Russian. No setting; a portal without the module says and looks the same as before. Start with
  `docs/languages.md`.
- In such a portal a text of the server is shown when it is marked by `data.code` (`createAppError`), in whatever language, and an unmarked one is technical. Everywhere else a text in Russian
  is still enough. Your text under a code of ours stays yours; our refusals with values in them name their word in `data.said`, only in such a portal.
- In such a portal a number field takes `2,5` for two and a half where a comma parts thousands, unless exactly three digits follow.
- `codeLetter({ language })`: the letter with the code in the person's language.
- Four refusals have got a code, 502 and 503 with the former text: `STORAGE_UNAVAILABLE`, `LIVE_UNAVAILABLE`, `RIGHTS_CHANGING`, `READ_TOO_SLOW`.
- The guard `messages`: the keys of all languages are the same, a key written in the code exists, and a word of the package said another way is one it has. Silent without
  `@nuxtjs/i18n` and where messages are not in JSON.
- `nuxt-stack inspect` in such a portal looks for a text of the server without a mark instead of an error in English.
- `FilterBar` has `zone`: whose days `preset-as="days"` counts, `America/Detroit`. By default those of the browser, as before. The calendar opens on the day of that zone and marks it as today.
- **For everybody:** an uploaded file whose content is not what its name says is refused with the code `UPLOAD_DAMAGED` instead of `VALIDATION_ERROR`; 422 and the text are as before.
- `nuxt-stack inspect` looks for the words about a failure in the language of the page, and presses buttons in English and Spanish too.
- **A query may say which days it shows:** `meta: { live: [{ table: 'tasks', days: ['2026-12-01', '2026-12-31'] }] }`, beside `of` or alone, for a page of one month over all circles. It sleeps through
  changes of other months; a row that goes to another day is told to both. The table names where the day of a row stands: `watch(…, { days: 'completeTill' })` or
  `{ days: ['from', 'to'] }`; the migrator step then writes its function anew. Without `days` nothing changes. In doubt (no day, a bulk, a loss) the page is read as before
  (`docs/realtime.md`, «Queries name their tables»).
- The guard `liveQueries` finds `days` of a table whose `watch` names none, and the inspection a page that shows a row outside of the days it names.

## 3.26.0

Роботу: можно

Live data after the first portal has tried them.

- **A query may say through whose circle its rows come:** `meta: { live: [{ table: 'tasks', of: 'group/salon-88' }, 'users'] }`. For a person in many circles on a page
  about one of them: it is read again for the changes of that circle, not of all. The plain name stays what it was. The guard `liveQueries` and the inspection know
  the form: a page that names the wrong circle is found (`docs/realtime.md`, «Queries name their tables»).
- A topic told to a list of circles reaches the queries of each of them, also in a tab that is in several.
- **A table of another application in the same database can be watched** with its owner's `grant trigger on … to <role of the migrator>`: the step `realtimeSchema` takes nothing
  that only an owner may do, also when the table is taken off the list. Without the grant it stops and names it.
- `defineLiveRead` looks at the parameters after the session and the ability: a guest gets 401 and a stranger 403, not a 400 that says what the parameters have to be.
- The guard `liveTables` no longer takes a difference for a rewrite: a `delete` of a list, or a `delete` and an `insert` that stand in different branches, are passed over. An entry
  in `rewritten` that has become needless is named by the guard: remove it.
- **What a request sets going for others no longer runs in its context:** the look at the log and `onRows`, a run of `defineLiveRead`, the reading of many sessions, the count of the
  pushes, a debt to the gate. They carried Sentry's person and trace, and any `AsyncLocalStorage` of the project, of whoever came first. An error of a run that several people wait for
  is reported once and without a name; of a run for one person, with his. Code inside `read`, `own`, `readMany` and `onRows` that took something from the request that way has to get it otherwise.
- The inspection no longer takes the statements of the session (`readMany` of `defineSessionPlugin`) for those of the page: false «таблица не названа в live» are gone. What an answer
  asks itself counts for it, also with the text of the session. A handler that calls Better Auth by itself asks for its answer: use `readSession` of `/access/server`.
- The inspection proves pages that name tables of rights: 401 and 403 while a row stands changed are an answer, what `realtime.move` and `realtime.end` say counts as heard, a page
  that has gone elsewhere is opened again, and no other tab opens a page meanwhile. A table that could not be judged is named with the reason, the rest of the page is proven. New
  findings are possible on pages that could not be inspected before.
- `/test/realtime`: `await settled(db)` in a test of the portal, after its people and rights are made: the changes are told at once, without the pace of the reader (`docs/realtime.md`, «Tests and `nuxt dev`»).
- **A deployed migrator stops without the gate:** with `stack.realtime` the step `realtimeSchema` asks for `REALTIME_GATE_URL` and `REALTIME_GATE_KEY` before the first migration and names what is missing: else the
  rollout is green and no page is live. **The pod of the migrator needs both variables, as the server does.** To roll out before the gate exists give the address and the key it will have.
- **A change in the first seconds of a page is seen at once,** not after six seconds: the connection comes when the page has its answers and the tab is idle, and nothing is waited for when nothing is being
  read. A page opens with as many requests as before, and the first screen weighs the same.
- **The session of the tab is renewed with what it has missed:** after `realtime.move` and `end`, when messages were lost, and when a new pass says that the server knows other rights than the tab. When something in its
  `user` has changed, everything live on the screen is read again. A page where nothing has happened asks no more than before. A portal that made its session a live query for this may take that away.
- `defineVoice({ live: ['users', 'roles'] })`: the tables its `people` and `audiences` ask. The menu and the inbox are then read again when they change, and the inspection no longer finds them unnamed.
- `nuxt-stack inspect` could sign itself out: a button that sent its write more than half a second after the click got it to the stand between two buttons or two steps. What is pressed is now refused writes until the page is left, and a window it has opened is closed with it.
- `nuxt-stack inspect`: a page that `definePageMeta({ ability })` refuses a role is passed by, not reported as «не осмотрено».

## 3.25.0

Роботу: можно

Live data on every page, `stack.realtime`. Nothing changes until a project turns it on, but for the header `Server-Timing` on the answers to a `GET`.

- **Every query on a signed-in person's screen renews itself** when a row it is made of changes, whoever has changed it: a page, a job, a migration, SQL by hand.
  `stack.realtime` with `server/realtime.ts` (`/realtime`), the list of tables and the migrator step `realtimeSchema` (`/realtime/changes`), `provideRealtime` in
  the tab (`/realtime/client`, needs `centrifuge` 5.9). A query names its tables, `meta: { live: ['claims'] }`. Without it, or with the connection down, pages work
  as before. Start with `docs/realtime.md`; whoever runs the gate and Centrifugo reads `docs/realtime-gate.md`.
- **Bulk writes are told to whom they concern:** an import of thousands of rows reaches the groups it touched and the records that are open, not everybody.
- **A read after a change brings only what has changed:** nothing (204), the new and changed fields and rows, or the whole (header `x-realtime-state`). `queryFn` gets
  the whole answer as before. It works under the wrappers of `/access`, which also answer every `GET` with `Server-Timing` (`run`, `rest`).
- **A live query is read at once after a change,** and under a stream of them rests as long as the pod says. Reads dearer than 200 ms wait their turn apart, so no
  list waits behind a report.
- **`/realtime/read`: `defineLiveRead`.** Readers of one list share a run of its query, their sessions are read with two statements for all and their personal fields with one. With it:
  `listRead` of `/lists`, `sessionsTogether` of `/better-auth`, `defineSessionPlugin({ readMany })`.
- **Rows sent by the server, an option (`pushedOn` of `defineLiveRead`)** for one or two boards that many people look at with the same rows: after a change the pod
  sends the difference and nobody reads. Rows then travel in messages, so a right that is taken away is cut in under 0.3 s by `realtime.move`, and only within a
  minute without it. Not for a portal whose rows are personal or secret.
- **Say when rights change:** `realtime.move` or `realtime.end`, and `end` where sessions end (`docs/realtime.md`, «When rights change»).
- **What live messages do and cost is in Grafana:** open tabs and people, messages and bytes by table, the time from the commit to the screen, how many tabs one run
  answers, what is lost. The gate alone is scraped (`docs/realtime-metrics.md`; `scripts/realtime-dashboard.ts` writes the dashboard and the alerts); nothing to do
  in a portal.
- **One connection a browser,** held by the tab seen last. `provideRealtime({ notice: { apply, ring } })` rings once in a browser; `useUnread(query)` keeps the number
  in the title of every tab; `useRealtimeState()` says whether the screen is up to date; `useItem` follows an open record.
- `/voice` and `/telegram/link` are live by themselves.
- Guards: `liveQueries`, `liveTables` (every table is watched or has a reason; stamps of programs; tables emptied and filled again) and `liveReads`. Without
  `stack.realtime` and `defineTables` they ask for nothing.
- `nuxt-stack inspect` proves that the pages are live: the tables each request has really read against `meta.live`, and a changed row of each against the tab. New
  findings can appear; a portal writes nothing for it.
- **The test stand of a portal with `stack.realtime` has real live messages** (the gate and Centrifugo start with it), so e2e tests see pages read again after a
  write of their own, and a read again may answer 204 or a difference. Production builds are unchanged.
- The gate and Centrifugo go out before the portals that use them.
- `/voice`: an open card «Что нового» keeps its length when the news are marked as seen elsewhere; it used to move away from under the finger.
- `firstScreen()` does not wait for ever where `deployGuard` is off or in `nuxt dev`.

## 3.24.1

Роботу: можно

It carries 3.24.0, which the robot did not install: read that section too.

- **A `UTable` knows its rows by their `id`.** Without `get-row-id` Nuxt UI knows a row by its place in the list. When a row came or went above, an
  open row menu stayed in its place, over another record, and «Удалить» deleted that one; so did a tick, an expanded row and what was being
  typed. Now the key is the row's own `id`, a string or a number. Nothing to do. Your `get-row-id`, in the template or in
  `ui.table.defaultVariants` of `app.config.ts`, wins.
  - Rows whose id has another name (`code`, `partner.id`) are still known by their place: give those tables a `get-row-id`.
  - A page that keeps `row-selection`, `expanded` or `row-pinning` by the number of a row (`{ 0: true }`) has to keep it by id.
  - A field in a row that changes places loses the focus and keeps the text: the browser does that to whatever is moved in the document.
- `nuxt-stack compare` names every place of a page that differs, not the first alone. The code of the package's own inline scripts is a kind of its own,
  `script`: a visitor does not see it. So are the links to files of the build that the browser may fetch ahead, `ahead`. The marks Vue leaves in the markup (`data-v-…`, empty comments) are no difference.
- «подпись усечена» no longer counts the words of a part that clips itself (a running line in the title of a banner) or is marked
  `data-inspect-ignore`: an entry in `known-findings.json` for it may go.
- The sign-in form: the light over the name is drawn by the tab, so the page the server sends has the same markup as before 3.24.0.

## 3.24.0

Роботу: можно

- **A page that names an outage itself comes back by itself.** Words from `failureText`, or `ownFailure` on the query, silence the strip, and with
  it went the asking anew: such a page stayed with its words after the server was back, until somebody pressed a button. Now only the words
  are silenced. Nothing to do; a detour through `isOutage` made for this may stay.
- `/version`: a tab forgotten for days renews itself. Half a day old or more, hidden for ten minutes, with nothing typed on the page, no open
  window, no sound, no write and nothing held, it loads the new build at a random moment within half an hour. It used to stay on the build it
  was opened with, and no cure ever reached it. `canReload` is asked with the reason `hidden`.
- The page inspection, a new finding «вечная перерисовка»: an animation without an end that changes anything but `transform` and `opacity`.
  The browser draws it sixty times a second for as long as it is on the screen: a shimmer by `background-position` in a menu took a quarter
  of a slow computer on every page. Move a veil by `transform` instead.
- «подпись усечена» judges the words, not the box: a veil or a badge drawn over a caption is not a cut caption.
- `/profile`: a failure that heals by itself no longer takes the focus to its tile. It goes there only from «Повторить», focused or pressed:
  one who only read the page got a focus ring out of nowhere, and Space opened the section instead of scrolling. The same in the chat.
- `/profile`: words of a failure given for the opened section alone no longer stay on the tile, beside the strip, once it is closed.
- `/voice`: what a portal calls on every page (`seedVoice`, `voiceKeys`, `openVoice` of `/voice/client`) no longer brings the reading of
  the summary and vue-query's observer into the entry chunk. A portal with `stack.voice` that seeds the summary from a plugin downloads
  about 2 KB less (brotli) on every page, the sign-in page among them.
- `/voice/announcement`: a layout that announces no longer takes the calls of the feed, the inbox and the launches with it, about 2 KB less on every page with the menu.
- The sign-in form: the light over the name is moved by the graphics card. It looks the same (compared frame by frame) and no longer has the
  letters drawn sixty times a second: 13 % of a slow computer before, under 1 % now.
- `/access`: a connection closed under the reading of a session (a rollout of the pooler) is read once more, and the person gets their answer
  instead of a 503. If that fails too, the first minute of such a break is `info` and not an event. `onReadFailure` gets `isPassing`.
- The browser part of Sentry is silent on the server of Google that opens a person's page to read it aloud (`Google-Read-Aloud`).

## 3.23.1

Роботу: можно

- `/profile`: the words of a failure and «Повторить» stay until the data come, on a tile, in an opened section and in the chat: at every new
  attempt, the person's or the strip's own, they used to give way to a skeleton, and the focus of a keyboard went with them. Once cured, the
  focus goes to the tile.
- `docs/profile.md`, «Devices»: the function of `readStateOf` as it was shown, `failureText` for every error, silenced the strip in an outage,
  and nothing read the list again. Whoever calls `failureText` for an outage of a section: see the example.
- `/voice`: a pod told to stop in the middle of its minute tick ends the step before the pool is closed. The tick used to go on and
  sent «voice: запрос к базе не выполнен (CONNECTION_ENDED)» to Sentry, in the name of the build that was leaving.
- The guard `deployWorkflows` asks about the folder of `stack.voice.news` too: where the filter of paths leaves it out, an entry pushed alone
  goes nowhere, and nothing says so. Red: add the folder to `paths` or take it out of `paths-ignore`.
- The test stand builds anew when a file in `changelog` changes; it used to serve the former words of the news. `buildInputs: ['changelog']` may go.

## 3.23.0

Роботу: можно

- **`/query`: `readStateOf(query, words)`**, what a section of the profile says of its own read: it waits, or the failure with «Повторить». The
  example of `docs/profile.md` («Devices») put it together from `isPending`, `failureCount` and `isError`, and between two attempts of an
  outage none of them held: an opened section closed by itself. Whoever has copied it, or gives `failure` without `isLoading`, takes the helper.
- **`/telegram/link`, a portal that sends by itself** (buttons, files): `telegram.note(person, 'sent' | 'blocked')` tells what became of the message; without it the row of the profile says «Ещё ни одно сообщение не дошло» for ever.
- **`/telegram/client`: `useTelegramRead()`**, the read behind the row, for `useAnswered`: the row alone does not tell «not read yet» from «no bot here».
- `/telegram/link`: `webhookSecret(token)` for a program that owns the bot's webhook and hands updates over. What it is made of does not change.
- The guard `oldChunks` also asks that the build is published by `publishAssets` of `/cli/publish-assets`: a script of the project's own
  may leave out the compressed copies, and nothing would say so.

## 3.22.0

Роботу: можно, кроме тех, у кого `defineVoice` — чат в меню называется иначе, свои тексты и тесты с прежним именем надо поправить

- **One chat has one name.** The line of the menu said «Сказать, что неудобно» and the tile of the profile «Чат с поддержкой»: now it is «Чат с поддержкой» everywhere, the name of the panel for a screen reader too. Mend what names the old one: tests, letters, news, a search of the project's own. Where «поддержка» is somebody else, `stack.voice.chat: { title: 'Чат с разработчиками', write: 'Написать разработчикам' }` names it once for all places.
- **A recording that did not come is asked for again**, once by itself and then by a button. One break of the link used to leave «Скачать запись» in its place until the panel was opened anew.
- **`/query`: `useAnswered(...queries)`**: the first answer of every read has come, for good. Look at how your profile waits for its data: `v-if="!devices.isPending.value"` takes the board away at each new attempt of a read that fails, with what is being typed on it.
- **`/profile`: an address may name a fact of the head.** `?row=phone` brings it into sight and lights it; one that is empty and `needed` opens its field. Send people there from a form that cannot go on without it.
- `/profile`: in a narrow head the pencil of a fact no longer drops under its value, and an address with an arrow no longer breaks inside a word.
- `/profile`: a long surname no longer breaks in the middle on a phone: «Выйти» beside it is its icon alone.
- In the drawer of a phone `<VoiceMenu>` draws no second line above itself. The cross of a notice answers a finger 10 px around it.
- The guard `lockedCommits` also compares the versions of `package.json` with those `bun.lock` was written for: after a trial of a candidate only one of the two files is easily put back. Red: run `bun install` and commit both.
- **`<VoiceMenu greeting="…">`** adds a sentence of the portal's own to the greeting of an empty chat, for a portal whose people have another correspondence beside this one.

## 3.21.2

Роботу: можно

- **`/profile`: «Выйти» no longer lies over «Сохранить» of the name.** At some widths, a phone among them, whoever saved the name was signed out. Take this version soon if your people have the page.
- **`/profile`: the board is level at every width and leaves no empty tiles.** The way of standing is chosen by how much of a tile would stay empty: a chat may be high, a tile with room says more of its section (the other devices by name, the chips that did not fit, values of further rows), two columns are taken where three would leave a hole. Nothing to do in a project; a test that counts the words of a tile may see more of them.

## 3.21.1

Роботу: можно

- **`/profile`: the columns of the board end on one line.** The chat goes down to the end of the tiles beside it and shows more lines when there is room, tiles of one row that nearly agree take one height, and the last tile of a shorter column goes down to the line. What stands above never moves for it.

## 3.21.0

Роботу: можно

Nothing changes until a project turns `stack.profile` or `stack.telegram` on.

- **New: `/profile`, one page of a person, described in data.** `stack.profile: true`, `<ProfileBoard :person :sections>` from `/profile/board`, types in `/profile/types`: the person on top, the chat of `/voice` beside (`chat`), sections as tiles that open where they stand. Nothing changes until a project turns it on. [docs/profile.md](docs/profile.md)
- **`/avatars/edit`** is built from the same file dialog and window as the camera button of the profile; nothing changes for it.
- **`/profile`, the rows of an opened section:** every kind changes where it stands, one row, one write. A failure is said beside the control and what was typed stays, a success lights the value; a switch moves at once and keeps the last press while it writes.
- **A new sign-in address by a code, the password, the question before what cannot be taken back and Telegram** (a code for the phone's camera, only a button on a phone, waiting until the person presses «Запустить») are windows that come from the network when first wanted.
- **`/profile/devices`: `devicesRow({ sessions, end, endOthers })`** makes the row of devices from what `createSessions().list` answers, with words for each and equal ones folded into one line.
- **New dependency `uqr`** for the QR code of Telegram; it comes with the window only.
- **`/telegram/link`: a person connects their own Telegram.** `stack.telegram: true` with `server/telegram.ts` (`defineTelegramLink` from `/telegram/link`) and the migrator step `telegramSchema` from `/telegram/link/migrate`: a link to the bot that connects once, the bot's webhook under its secret header (told to Telegram by a deployed server, or handed over by `handle` from a webhook of the project's own), `send` to people, `link`, `unlink`, `move`, `forget`, and `useTelegramRow` from `/telegram/client` for the row of `/profile`. Nothing to do in a portal that does not turn it on. [docs/telegram.md](docs/telegram.md#connecting-people--telegramlink)
- **A bottom drawer keeps clear of the home indicator and the sensor housing** (mobile defaults, every `UDrawer`): a `pb-(--safe-bottom)` of your own in one can go.
- **docs/sessions.md:** the example endpoints import what they use: server names are not auto-imported by the package's defaults, and as written they answered 500.
- **«Сказать, что неудобно»:** the box of a single picture takes the picture's shape, without bands beside it.

## 3.20.0

Роботу: можно, кроме тех, у кого `defineVoice` — «Сказать, что неудобно» стало чатом, свои тесты прежней панели надо переписать

- **«Сказать, что неудобно» is a chat**, as in a messenger: one conversation with the team instead of a form, «Мои сообщения» and «Дописать…». Bubbles with days, ticks and quotes; the page as a small label above the field, only when the words will start a new message; Enter sends; a recorded voice goes at once; what is sent is in the chat immediately, a failed one stays with «Повторить», survives a reload and is written once however late it is tried. While open, the panel reads the messages again every fifteen seconds. [docs/voice.md](docs/voice.md#сказать-что-неудобно-is-a-chat)
- Nothing to change in a portal. Tests of your own that drove the old panel (`textbox` «Что неудобно», «Дописать…», «Мои сообщения») drive the chat: `textbox` «Сообщение», «Ответить».
- A draft of the old panel keeps the words of the new message; words typed into «Дописать…» and the chosen page are dropped.
- **The line in the log says `"said": N`,** how many times the person has written in the message; `voice.mjs answer <id> --said N` refuses when they have written since. `show` and the list of those who answer name what a reply answers. The default limit is 60 messages and replies an hour instead of 10: in a chat a thought is several messages. What the person writes in answer to the team goes to its talk whatever page is open, and a reply from another page keeps that page: it stands in the list, in `show` and in the `page` of the line. The migrator step adds its columns by itself.
- **`accessTable`: the package's own parts need nothing written.** The routes of `/avatars` and `/voice` come with their records, a valid body and a stranger's record; a portal deletes its `params` and `skip` lines for them. Its snapshot may gain lines or lose «not described» and «no valid request» for these routes: re-record it once. With `mayEdit`, a role that may change another's picture lists the labels in `writes`, as for any other record.
- **`accessTable`, bytes:** `bodies` takes a `Blob` (its type is the `content-type`) or a `Uint8Array` (`application/octet-stream`).
- **`/avatars/edit`:** the focus starts at the photo, not at the cross; the bars beside an upright photo are dark in both themes. **`/avatars/person`** in a line of text no longer lifts it when there is a picture. **`/avatars/names`:** new `avatarProps(name, image)` for a component that draws `UAvatar` itself (the menu of mentions of an editor); initials of a single word are taken at `_`, `-` and dots, brackets are skipped.
- **`/voice/announcement`:** when the entry has `to`, its action is the main button and «Понятно» the quiet one before it.
- **`UModal` and `USlideover`:** a title or a foot of several lines keeps its height over a long body. Nuxt UI pressed them down to one line, and the words went over the edges. A long title keeps clear of the cross.
- **Scrollbars on Windows:** the first turn of the wheel already shows the bar, it used to be lost while the code came.

## 3.19.0

Роботу: можно

Nothing changes until a project turns `stack.avatars` on.

- **New: `/avatars`, pictures of people**, from choosing the circle in the browser to a small copy that is asked for once. [docs/avatars.md](docs/avatars.md) has the steps, what a project deletes and how old pictures move from a bucket.
- **`/avatars`: pictures of people, the server.** `stack.avatars: true` with `server/avatars.ts` (`defineAvatars` from `/avatars`) and the migrator step `avatarsSchema` from `/avatars/migrate`: two WebP copies per picture in Postgres, made by `Bun.Image` (Bun 1.5.0) without EXIF, served only to the signed-in (public owners to anyone) with `immutable`, uploaded and removed through `/api/avatars/*`, and `put`, `remove`, `forget`, `move` for the project's code.
- **`/avatars/person`: `<PersonAvatar :name :image />`**, one way to show a person over `UAvatar`: the small or the large copy by the size, loaded lazily; without a picture, or when it does not load, the initials on the person's colour. A picture that is not square is cut nearer the top, has a thin line inside its edge and is white under transparent parts. Silent to a screen reader unless given `alt`.
- **`/avatars/edit`: `<AvatarEdit :name :image :owner? @saved />`**: the picture on a profile, with a window that moves and zooms it in the circle by mouse, fingers, wheel and keyboard, shows it at three sizes and sends a square of at most 512 px (WebP, JPEG from Safari). A project deletes its cropper, its resizing and its HEIC conversion.
- **`/avatars/names`: `initialsOf(name)` and `tintOf(name)`**, the letters and colour of the same, for a place that draws its own.
- **The first screen of every portal is about 1.4 KB lighter:** the code of the floating scrollbars comes after it, and only where the system's own bars take room; the icons of `/tables` and `/voice` come with those parts.

## 3.18.0

Роботу: можно

- **`<VoiceMenu bar />`: «Что нового» and «Сказать, что неудобно» in a header**, for a portal without a sidebar: two icons in a row, the card opens under them. [docs/voice.md](docs/voice.md)

## 3.17.5

Роботу: можно

- **`/sidebar/top` on a phone: a link to the page already open closes the menu.** Nuxt UI closes the drawer on a change of the address only, so a press on the current page, «Все обновления» on the feed for one, looked dead. A handler of your own for it can go.

## 3.17.4

Роботу: можно

- **`/jobs`: a planned switchover of Postgres no longer opens an issue at the start of the bus.** While commits hang, a starting pod runs into the lock limit of pg-boss (`55P03`) and passes at the next attempt. A start now keeps such failures and connection drops at `info` for two minutes from the first one, and says `error` after that, however far apart the attempts are. Elsewhere a lock timeout is loud as before.

## 3.17.3

Роботу: можно

- **`/voice` on a phone: a panel opened while the drawer of the menu closes stays.** `openVoice()` right after closing the drawer, together with a move to another page, or a news entry with `to: '/?voice=new'` chosen in the drawer: since 3.17.1 the panel came and went with the drawer.

## 3.17.2

Роботу: можно

- **`nuxt-stack compare`: a build file served from the bucket of old chunks is no difference.** When the name of a file returns to that of a former build, the live site takes it from there, with a type that names no charset. It stopped the rollout of 3.17.1.

## 3.17.1

Роботу: можно

- **The classes of `/voice` come only with `stack.voice`.** 3.17.0 put them into the stylesheet of every project, 0.6-1.4 KB on each first screen.
- `openVoice()` from a button inside the phone's drawer opens the panel over the drawer. Once the panel had been open before, it lay behind it.

## 3.17.0

Роботу: можно

Nothing changes until a project turns `stack.voice` on.

- **New: `/voice`, «Что нового» and «Сказать, что неудобно»**, two lines at the bottom of the sidebar and what stands behind them. [docs/voice.md](docs/voice.md) has the four steps:
  `stack.voice: { news: 'changelog' }`, `server/voice.ts` with `defineVoice`, the migrator step `voiceSchema`, `<VoiceMenu />` in the sidebar's footer.
  - **News are files in git**, checked and rendered at build time. The line shows a dot while there is something unread, the card beside it the newest entries with a link to the page where it
    works, `/voice/feed` is the whole feed. An entry can be for some people only.
  - **A message is one field.** The page, the screen, the theme, the build and what the project names attach themselves, each with a cross. The answers come
    to the same panel, with a dot; an answer unread for two minutes goes to the project's `tell` in one transaction, for a letter or Telegram.
  - **Many files and the person's voice**, once `defineVoice` has a `storage`: up to 30 files of any kind (200 MB each, 500 MB together) by a button, a drop or Ctrl+V, pictures as small copies; a recording
    up to ten minutes that goes on while the panel is shut and pages change. A machine outside may read recordings: `bun server/voice.mjs files <id> --json` and `transcript <id> <file>`; the words
    then stand under the recording for both sides.
  - **`/voice/inbox` is for those who answer.** An entry with `answers: 17` closes message 17 once it is live and tells its author.
  - **A log line at every change** (`people-voice {…}`, never a word of the person), repeated every hour while nobody has answered, with the number of recordings not read yet, and `bun server/voice.mjs list | show | take | answer` in the pod.
  - `openVoice(message?)` opens the panel from the project's own button or search; `voice.move(from, to, tx?)` and `voice.forget(person, tx?)` for two logins of one person and a person deleted.
  - Optional: `/voice/announcement`, an entry shown once in a window, with its page for an administrator.
  - The first screen grows by about 3 kB; the card, the panel and the pages come when they are opened.
- **`nuxt-stack check` keeps the weight of the first screens** in `.tmp/check/result.json`, field `firstScreen`, of a green run too: what a version adds is seen before it crosses the limit.
- **Nothing unsent is lost to a reload of the package's own**: while something in the tab holds (files not sent, a recording that runs), neither a new version nor a lost chunk reloads it, and a page
  that cannot open says why.
- `/uploads`: a purpose may limit what one person uploads in a day and never writes, `unwritten: { files, maxMb }`, and write private files into a public storage, `isPrivate`.
- `/uploads`: files of the package's own parts (purposes `nuxt-stack/…`) are cleaned by those parts, `collect` passes them by.

## 3.16.3

Роботу: можно

- **A link one has visited no longer blinks black** as the mouse leaves it or presses it. Since 3.16.0 a link inside the portal gives its
  address up under the mouse; on getting it back the browser faded the colour of a visited link in from black, about 0.1 s, most visible in
  the dark theme. The address now comes back once the look of the hover has faded, and with no transition of its own.

## 3.16.2

Роботу: можно

- **The page inspection at the end of a test follows a page that goes elsewhere** (the end of a sign-in): it is measured where it has come, not left out with "Cannot read properties of
  undefined", and a finding is named after the page it was seen on. With `test/known-findings.json` such a page may show a finding for the first time: mend it or write it down.
- **Fewer false findings.** «подпись усечена»: a caption under a `UTooltip` with its full text is clean, `title` is not asked for. «значок на тексте»: a counter or a button on a line the
  padding of the field keeps free is no finding, until the text is so long that it scrolls under it.
- **The chip of a filter shows a long value in a tooltip** when it does not fit. `valueLabel` of a text filter is whole now: it used to be cut at 24 characters before the chip got it.

## 3.16.1

Роботу: можно

- **A collapsed sidebar keeps 1rem of padding at any width of the window.** With more of it, usually on a wide screen only, the mark of the open page was narrower than its icon. Now
  the line `in-data-[collapsed=true]:px-4` in `ui.dashboardSidebar.slots` can really go: 3.16.0 said so too early.
- **No logo in a collapsed sidebar:** draw it with `v-if="!collapsed"`. The documents used to leave it to the project.
- **`nuxt-stack check --retry` runs a failed test again when a helper has written it** (`firstScreenTest`): it asked Playwright for the file of the helper and got "No tests found".
- **`nuxt-stack check --retry` handles a script of several commands** (`playwright test --grep-invert @serial && playwright test --grep @serial`): it repeats the red tests of the one that failed
  and then runs those after it, which had not started at all. It used to hand the files to the last command only.
- **When the second try finds no tests, it says so** instead of looking like a new failure.
- **`firstScreenTest`: sockets open and stay silent.** A frame about a record of a neighbouring test made the page read again, and the number of waits changed from run to run. A socket silenced
  in `prepare` for this can go.

## 3.16.0

Роботу: можно

Nothing has to change in a project.

- **A picture from `public/` is no longer broken in a project with a CDN.** `<img src="/logo.svg">` in a template was compiled into an address on `app.cdnURL`, where the rollout puts
  only the build, and the bucket answered 403. Now it comes from the site itself. In CSS `url(/logo.svg)` still leads to the CDN: keep such pictures in `app/assets/`.
- **A collapsed sidebar stands on one line.** With a padding of the project's own the icons of the menu and of the search stood to the left of the buttons above and below.
  Your `in-data-[collapsed=true]:px-4` in `ui.dashboardSidebar.slots` can go.
- **The browser no longer writes the address of a link over the corner of the portal.** A link of the portal has no `href` while the mouse rests on it, and an ordinary one at a
  press or a key. Links to other sites keep the bubble. [docs/defaults.md](docs/defaults.md#factory-settings). A browser test that reads `href` of a link after `hover()` or
  `click()` will not find it: read it before, or find the link by its role.
- **`nuxt-stack check:live` asks for the pictures of the pages** (`pictures`): one that answers 403, or with a page instead of a picture, makes the check red. Tests see no such
  failure: a stand has no CDN.

## 3.15.0

Роботу: можно

- **`nuxt-stack compare`: a portal that uploads its Sentry maps inside the build is no longer "overwritten" at every version.** Its scripts differ from a build with
  the deferred upload by the last line only, `//# debugId=…`, which the plugin takes off.
- **`nuxt-stack check --retry`: up to three failed tests of a suite get a second try**, alone, and are named under `flaky` if it helped. For the version robot: one test that depends
  on luck no longer stops a rollout. Without the flag nothing changes. [docs/checks.md](docs/checks.md#all-checks-in-one-go-nuxt-stack-check).
- **Component tests take several times less memory** (`/test/component`): Nuxt's auto-imports are found by the parser of Vue's own compiler, not by `unimport` with the native `oxc-parser`. In
  `bun test --isolate` that addon kept the globals of every test file alive: 150 files took 6.5 GB in one worker, and the system killed workers without a word about the tests they
  held. `unimport` can leave your `devDependencies` when you like.
- `.tmp/check/result.json` names the failed tests too: `fails`, beside `skips`. `problem` of `compare` is one line, the end of the server's log goes to the screen only.

## 3.14.1

Роботу: можно

- **`/sidebar/menu`: a dot stands for a number only** (`12`, `9+`), not for a word such as «бета»: a `chip: false` written for that can go. A group of nothing but
  groups no longer begins with an empty section.

## 3.14.0

Роботу: можно

Nothing has to change in a project; the menu component is there when you want it.

- **A menu that works in a collapsed sidebar: `@mttzzz/nuxt-stack/sidebar/menu`.** A vertical `UNavigationMenu` with the same props, listeners
  and slots. Collapsed, a group lists every level (a group inside it is a section), the group of the open page is marked, a `badge` is a dot on
  the icon, and the list closes with the page chosen. What was opened by hand stays open through a collapse, and a menu that started collapsed
  shows its `defaultOpen` groups.
- **What a project does:** replace `UNavigationMenu` in the sidebar's default slot with `SidebarMenu` and remove your own section list for
  `#item-content`, the `chip` and `active` mapping and the `:key`. A menu kept unfolded over a reload stays your own code.
- **A new `default-size` of a sidebar reaches those who have been there.** Since 3.13.0 the width stood in `localStorage` for good beside the collapsed state,
  `resizable` or not, and the kept one won. Now it stands only while the project gives the same width. Damaged numbers are gone with it.
- **Safari: the active tab at the edge stays in view whenever its label grows,** not only while the first web fonts are on their way: one opening in eight
  missed a font that was asked for later.

## 3.13.0

Роботу: нельзя — тема и сворачивание меню переезжают наверх боковой панели.

- **One switch of the theme and one top of the sidebar.** `@mttzzz/nuxt-stack/sidebar/top` draws the logo, a light/dark button and the
  collapse button in `UDashboardSidebar`'s header; collapsed, the button that opens the sidebar stays at its height and the theme goes under
  it; a phone's menu has the logo and the theme. Without a sidebar there is `/sidebar/theme-button`. People see «Тёмная тема»/«Светлая тема»
  and «Свернуть меню»/«Развернуть меню».
- **A collapsed sidebar stays collapsed after the browser is closed**: `UDashboardGroup` keeps it in `localStorage`, not in a session cookie
  (panel widths too). Once, a sidebar collapsed before the update opens again. A server-rendered dashboard wants `storage="cookie"`.
- **A collapsed `UNavigationMenu` can be used by everybody.** Its icons had no name for a screen reader, and a group with `children` opened on hover only, out of
  reach of the keyboard and of a finger. Now the names are there, tooltips are on, and a group opens by a press, closes when a page in it is chosen, and scrolls in a low window. **It shows one level:** pages under a child
  of a child are out of reach until you draw them ([docs/interface.md](docs/interface.md#the-top-of-the-sidebar-and-the-theme)). Drop your own `tooltip` and `popover`: the guard
  `keyboardClicks` points at a bare `popover`; `:popover="{ mode: 'hover' }"` spelled out stays yours.
- **New guard `themeSwitch`.** It points at another theme switch (`UColorModeButton|Select|Switch`, a `UDashboardSearch`/`UContentSearch`
  without `:color-mode="false"`, an assignment to `preference`). Replace it with the package's, drop your header's column `ui.header`, and put
  a theme that follows a host app into `except`.
- **`nuxt-stack compare`: a page that only names a build file by its new name is no longer `page` changed.** The file itself is still in the list, and a tag that
  is gone or stands in another order is still a difference.

## 3.12.0

Роботу: нельзя — меняется вид прокрутки на Windows, посмотрите свои страницы с прокруткой.

Not released on its own: it came out with 3.13.0. Moving from 3.11, read both sections.

- **Scrollbars take no room on Windows, and nothing shifts when a list starts to overflow.** Where the system draws classic bars (Windows, a
  Mac with a mouse; Chrome, Edge, Safari) the native ones are hidden, and a thin thumb floats over the list under the pointer or being
  scrolled, as on a Mac: it appears, gets wider under the mouse, can be dragged, and it fades a second later.
  A press beside the thumb goes to the content.
  Content is about 10 px wider where a bar used to stand. Trackpad Macs, iPhones and Android see no change.
- Nothing to do in a project. `[scrollbar-width:none]` hides a bar as before (on a textarea the thumb stays); `[scrollbar-width:thin]` on a
  place keeps its native bar; `stack: { scrollbar: false }` keeps the native bars everywhere. A box of your own with `resize` (not a
  textarea) needs `[scrollbar-width:thin]`. Your own `::-webkit-scrollbar` rules still have no effect. Native `<dialog>` and popovers keep
  the native thin bar.
- **Safari: the active tab at the edge stays in view when a web font arrives late** and the labels grow. A list the person has moved is left alone.

## 3.11.1

Роботу: можно, кроме тех, у кого `UStepper` — шаги сдвигаются на несколько пикселей.

- **Titles of neighbouring steps no longer touch on a computer** when a long `UStepper` scrolls: the gap was there on a phone only.
- **The step after the active one is in sight** when the page opens, not past the edge: it is pressed most. Your own centring of the active step can go.
- **A round icon button in the phone header is round again,** not an oval.
- A header button that keeps its words needs them as `label`: with words in the slot its icon stays. And the yellow icon of a warning alert, new in 3.11.0,
  shows on a computer too.

## 3.11.0

Роботу: нельзя — на телефоне меняется шапка, важные кнопки в ней надо пометить `data-worded`.

People will see a different phone screen; on a computer only tabs and steps that did not fit change, and the icon of a warning alert.

- **The phone header stays one row.** Below `sm` a button with a leading icon in `UDashboardNavbar`'s `#right` shows only the icon, its words stay for a screen
  reader, and the title takes the room. Deleting, saving and sending keep their words and give up the icon: a button of the `error` colour and a
  `type="submit"` by themselves, any other one you mark with `data-worded`. **Look through your headers for such buttons** («Отправить», «Оформить», a save
  that is not a submit), and for those whose words are the chosen value (a period). Give the words as `label`: with words in the slot the icon stays.
- **The header title is `text-sm` on a phone;** a plain title or a wrapper's `<span>` takes up to three lines, and your own rules for that can go. A title of your
  own markup (`<div><span>…</span><UBadge /></div>`) is left alone: keep `max-sm:whitespace-normal` on it, or it is cut off.
- **Tabs and steps that do not fit scroll sideways**, labels whole, the active one in view when the page opens, Safari included, at any width: beside an open
  side menu a laptop has no more room than a tablet. Where they fit, nothing changes. Your own `overflow-x-auto`/`shrink-0` on tabs and your own `scrollIntoView`
  of the active tab can go. The line under link tabs is a shadow now; a list with a `border-*` of yours keeps yours alone.
- **Soft and subtle warning alerts keep a yellow icon**; the words stay the dark amber. An alert whose colour you set yourself keeps it.
- **List table: a row pushed out by a new one is asked for again.** A quiet refresh could keep the row count and leave the last row unread on a list
  that fits the screen, with nothing to scroll (`useListScroll` now watches `hasMore` too).
- **List table: a filter at its default is the page's own.** With only defaults set, an empty list shows your `empty` words, not «Ничего не нашлось»
  with a button that removed your default. Say it in `empty` if the default narrows («Открытых заказов нет»).
- **List table: long words are cut in the columns' cells only**, so a chart in an `#expanded` row no longer breaks its labels letter by letter.
- **List table on a phone with the keyboard up** keeps its column headers: the footer goes below the edge instead of over them.
- **List table, development:** columns wider than the table on a laptop are named once in the console — lower `width`/`minWidth` or use `from`
  (the recipe is in `docs/tables.md`).
- **Inspector `мелкая цель`:** a small control hidden under a sticky header is no longer a target or anyone's neighbour; drop such entries from the
  known findings.
- **New guard `listSearch`:** `v-model.lazy` on a list's search erases typed text when the answer comes. Where it is found, keep the text in a ref,
  send it on `@change` (`docs/tables.md` shows it) and copy `list.search` back into the ref when it changes.
- **`nuxt-stack check` names skipped tests when an agent runs it too:** Bun prints less to an agent, and the names were lost.
- **`nuxt-stack inspect`:** table heads kept for a screen reader are no longer "text on the next cell".
- **A notice that lost its code to a break in the network no longer swallows the next one.**
- **The documents and comments of the package are in English.**

## 3.10.0

Роботу: нельзя — новые гарды просят записать число нынешних мест, меняются цвета состояний.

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

4. Migrations written by hand need a schema snapshot once, [the recipe](docs/defaults.md#adopt-without-fixing-everything-at-once); or `migrations: { skip: 'reason' }`.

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
  [docs/tests.md](docs/tests.md#a-bad-service--testbad-service).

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
  place goes to `except` with a reason. [Details](docs/defaults.md#adopt-without-fixing-everything-at-once).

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

Роботу: нельзя — нужны `stack.search`, прелоад тестов и строка в `lefthook.yml`.

Not released on its own: everything here came out with 3.9.0. Moving from 3.7, do both lists.

- **The read failure strip does not wait for the retries to run out.** The server was down when a page was opened, and a person looked at an empty skeleton for 10–12 seconds. Now
  the strip appears three seconds after the read starts if there has already been a failure, and after ten if the server is silent: «Сервер отвечает дольше обычного».
  When a refresh of data already shown gets failures, «Данные не обновляются с 12:40» also appears after a few seconds, not twelve. If after a failure
  the new request goes silent too, the strip aborts it itself; before, the data did not come back until the tab was reloaded.
- **A table does not silently stay stale.** When a quiet event-driven refresh of `useInfiniteRows` failed, the rows stayed as they were until the next event, even
  after the socket reconnected. Now the strip says «Данные не обновляются с 12:40» and re-reads by itself.
- **The strip also reports a failure to load a table and its next page,** if the table did not name it itself through `failureText`. Keep the panel under
  the table for a refusal on the merits: `v-if="list.failure.value && !isOutage(list.failure.value)"`. It can be removed only starting with this version:
  before, the strip did not know about such failures.
- **New: `watchDirectRead` from `/query`** — hands the strip a read of your own store, one that bypasses vue-query and `/tables`. Without it, if you remove your panel, nobody
  will report the failure. [docs/errors.md](docs/errors.md#strip-about-a-failed-read).
- **One action — one notification.** On a 503 there used to be two: the general one from `unavailable` and your own from `onWriteFailure`, and their wording contradicted each other, while a batch of writes
  produced them one per write. Now `unavailable` waits 0.3 seconds and stays silent if the project named the failure through `failureText`. If you suppress your own
  errors while the general notification is visible, remove that: it now arrives last.
- **New: `isOutage(error)` from `/errors`** — the server or the connection is at fault, not the request itself. The strip reports such a read failure, and your own error
  panel is needed only for a refusal on the merits: `v-if="error && !isOutage(error)"`. Without this the panel replaces the strip when the retries run out.
  If you removed the panel, check the placeholder: `v-else-if="!data"`, not `isPending`. Otherwise after a failure the page will say «Заказов нет» under the strip.
- **The tab opens if the connection has died but the server is alive.** `waitForSession` waited two minutes for the lost response and showed the 503 screen. Now
  it asks again after 30 seconds of silence.
- **The page learns sooner who is signed in.** The `/api/auth/get-session` request leaves together with the HTML, not after the code loads, and its response goes to
  the first read of the Better Auth client. At 120 ms to the server, the session and the data that depends on it arrive earlier: by 120–150 ms on the first opening, by
  60–80 ms on a repeat one. It works for everyone who has `stack.access` enabled; nothing to change in the project, the server still receives one request.
  Pages with `access: 'public'`, except the sign-in page, make no early request. If you set up such a request of your own, remove it. If the Better Auth endpoints are not at
  `/api/auth` or the client sends its own headers, turn it off: `access: { earlySession: false }`. A test that fails `get-session` while the
  page is opening and counts requests will see one more: the first failure goes to the early request, and the app immediately sends its own request.
- **The page opens sooner: the Sentry SDK loads after the first screen.** It travelled in the first file of every page and took up 31 KB of compressed code in it
  and 113 KB of parsing. Now it is a separate file: it is fetched when the tab becomes idle, but no later than two seconds after start, and on the first error
  immediately. On a phone with a slow network a button appears about 0.2 seconds earlier. What happened before the SDK is not lost: errors, console lines and
  calls to `/logger/client` are sent with their own time, stack and tags, and if the page was closed earlier or the SDK file did not arrive, they are sent without it. What
  changes and what to do on your side:
  - without the SDK each different error leaves once per page: copies thrown from the same place are not sent. Up to 30 wait for the SDK. A page that is being closed sends 64 KB of them, the browser allows
    no more in the background;
  - do not import `@sentry/vue` in page code: the SDK would return to the first file. Remove it from `vite.optimizeDeps.include`: it no longer loads in dev;
  - event breadcrumbs lack the clicks, requests and navigations of the first seconds: the SDK records those itself;
  - an event sent without the SDK has no logger arguments and no breadcrumbs; it can be recognised by `sdk.name: nuxt-stack.early-beacon`;
  - an error from a handler set through `addEventListener` arrives as an uncaught window error, without the handler name;
  - a test that waits for an event at `/api/sentry-tunnel` waits for it up to a couple of seconds longer: the SDK loads first.
- **Sentry events from the browser are not lost when many come in a row.** The SDK does not read the tunnel response, and Chromium considers such a request unfinished and after
  64 KB sent — about a dozen events — rejected the following ones until the page memory was cleaned up. Now the response is read to the end. Nothing
  to change in the project.
- **New: `portal()` from `/better-auth` — only what is named responds to the outside.** A tab calls four to six Better Auth endpoints, while with
  plugins Better Auth responds on about fifty, and a new version brings more. With the `portal({ open: [...] })` plugin, sign-in and what the portal named are open, everything else is a 404 without
  a body; `auth.api.*` on the server works as before. The email limit, the refusal to an unknown address and the client address behind the gateway are already inside: remove `disabledPaths`,
  `clientAddressOptions`, `createCodeQuota` and `refuseUnknownEmail` from the config. Reading the session no longer runs into the general Better Auth limit:
  a hundred requests in a row from one address is the whole office, and a colleague would see a white screen. Before switching:
  - `portal()` refuses an unknown address in words. Where success has been the answer until now (the list of addresses is secret, registration is open), set
    `unknownEmail: 'allow'`;
  - if applications connect to the portal over OAuth, name their addresses too: `/jwks` is needed by the portal itself if `requireMcpAuth` has `jwksUrl` set, and instead of
    `/error` you can set `onAPIError.errorURL`;
  - cover the list with a test: `openPaths(auth)` answers what is open, and an entry with a typo or a connection that is missing something is an error. A
    closed endpoint that your own page calls is reported by Sentry; requests from others are a line in the log.

  The former way, `disabledPaths` with `CLOSED_AUTH_PATHS`, works as before. [docs/sign-in.md](docs/sign-in.md#what-responds-to-the-outside--portal).

- **New: `/people` — who among people can change whom, one rule for the server and the buttons.** `definePeoplePolicy({ outranks, owner })`: a ladder of roles
  (`byRank`) or permissions from the database (`byPermissions`). Nobody touches a senior or the pinned owner, people do not block, demote or delete themselves — also not
  from an "as user" sign-in, and nobody can grant permissions beyond their own. Even the owner does not change the owner's email: the portal recognises the owner by it. `assert` in an endpoint answers 403 with
  words, `can` is for a button, `refusal` gives the same words to the screen, `isOwner` says whether this is the owner. Changing the email is a separate action: the sign-in code would go to the new
  address, while phone, position and other card fields are `rename`; check it on any edit. A form that sends the whole card
  gets saved: the previous role and email are not an edit. Signing in "as" can be stricter than editing — `mayImpersonate`. Replace your own checks of this kind.
  [docs/people.md](docs/people.md).
- **New: `/test/people` — the same rules on a live portal server.** `peopleRules({...})` under `bun test`: the project provides roles, people and its own requests, and
  the rules check the refusals, that the database stayed as it was, and that blocking, demotion and deletion end the sign-ins the person opened under someone else's name.
  If «из него под третьим не войти» went red, the Better Auth endpoint allows signing in under another name once more and loses track of who signed in: put the rule in
  `hooks.before`, as in [docs/people.md](docs/people.md#signing-in-as-another-person). Be sure to pass `act.edit` (a field without an action of its own, e.g. phone) and `saveCard` (name and role
  in one request) if the portal has such requests: without them holes in the edit endpoint stay green.
- **`defineListHandler`: `scope` and `fetch` also get `session`.** A list of people with answers to "what can be done with this one" is built without `runList`:
  `peoplePolicy.can(ctx, row, 'ban')`.
- **New: `stack.search` — whether the site is visible to search engines.** `false` puts `X-Robots-Tag: noindex` on every response and serves its own `robots.txt`, a list of paths
  opens only those pages, `true` changes nothing. `Disallow: /` does not close search: a page address from someone else's link gets into the results even with it.
  Answer in `nuxt.config.ts`, the new `search` guard requires this; with search closed, delete `public/robots.txt` and the `robots` meta tags.
  [docs/defaults.md](docs/defaults.md#search-engines--stacksearch).
- **`UTable`: the empty table text is centred on the screen, not on the table.** On a phone a wide table pushed «Ничего не найдено» and «Повторить» past
  the edge. The content of `#empty` and `#loading` must be a block (`<div>`, `UEmpty`): the theme cannot move bare text. Remove your own classes added for this.
- **`useSelectSearch`: clicking a visible row selects it immediately,** even while the response to the typed text is still on the way. In 3.7.1 the click too was cancelled until the response, although
  only Enter needed that: Enter takes the highlighted row blindly.
- **`useSelectSearch`: the list itself reports waiting and failure.** In a form window the dimming covers the strip, and the list said «Нет данных». Now
  `items` contains, instead of options, «Загрузка…», «Не удалось загрузить список» and «Повторить», and without the right — «Нет доступа к списку». Check on your side:
  - if you search among the options or take the first one, use `options`: `items` may contain these rows;
  - if you build your own items from `items`, keep the whole row: `{ ...item, disabled }`;
  - the `#item` slot also gets the «Повторить» row: tell it by its `icon`.

  No right to the list — the labels the page gave itself through `setSelected` stay.

- **`useSelectSearch`: the selection is not lost while the names are on the way.** It is shown immediately, labelled «Загрузка…». With `multiple`, a choice made before
  the names arrived erased the previous one, and after a successful retry the field still said «Не загружено». If a name could not be read, the strip says so, and its
  «Повторить» asks for it again.
- **Filters: a chip gets its label as soon as the server comes back.** Before, a failure of its label was silent, and it was re-read only when the network blinked.
  In the editor, something that was not read is named «Не загружено», not «Нет в списке».
- **Filters: type a name and press Enter right away — the wrong one is no longer selected.** Before the response to the typed text, Enter took the first row of the previous list, as in
  selects before 3.7.1.
- **Server-side Sentry — only in a Kubernetes pod and not in a lane with tests.** A production build started for a check sent its crashes to the production project. Now Sentry is
  off there and writes a line about it to the log. If the server does not live in a cluster, set `SENTRY_DISABLED=0`.
- **The rollout guard knows the `podSecurity` key:** it needs a chart no lower than 1.15.0.
- **The `checkScripts` guard: the `fmt:check` step in `lefthook.yml` must be pinned to a machine with a full checkout:** `LANE_PLACE=<machine>` at the start or in `env`,
  or `--on <machine>`. `AGENTS.md` and `docs/` do not travel
  to a copy on another machine, and the check there is green however they are formatted.
- **The run brings up the test stand itself.** `stack.assertReady()` no longer refuses when there is no server; it builds the project, applies the migrations
  and waits for readiness. The stand lives as long as at least one run is going, and 12 seconds more; a build that has started is finished even without a run, and the next run receives it
  already built. If the sources changed, the next run builds anew; if the migrations changed, it restarts the stand and applies them. If it failed, the error has the code and
  the end of the `.tmp/test-stack/server.log` log, once per run. Details — [docs/tests.md](docs/tests.md#stand). What to do on your side:
  - put `await stack.assertReady()` at the top level of the preload and remove it from `beforeAll`: the hook has its own time limit, and the build does not fit into it;
  - put it before everything that touches the database, both in the preload and in `globalSetup`: in a new lane the stand creates the database;
  - «поднимите стенд заранее» ("bring up the stand in advance") in comments, scripts and instructions is outdated. `test:server` is needed only to keep the stand up between runs as well.
    Runs do not stop such a stand, and after an edit of sources or migrations they refuse to run on it: stop it, and the run brings up a new one itself;
  - remove `test:down` from scripts where tests go one after another: it stops the stand for a neighbouring run too;
  - name migrations that are not in `drizzle/` in `buildInputs`: otherwise a stand that is still up will not notice a new migration;
  - do not start a run that clears tables alongside another one: they share one database.
- **Tests run on the code that is on disk.** If a source file was broken and restored while a build was going, the broken one got into the stand, and the stand was considered
  built from the good one. Now the stand builds anew, up to three times. A build that itself rewrites files in `app`, `server` and its other own
  inputs will no longer bring up the stand: let it write to `.nuxt`.
- **A lane service is asleep — the run names it in the first seconds.** It queries Postgres and Redis before the build, the neighbour services from `readiness` while the build is going.
  Without Redis the server considers itself ready, and before, this was learned from tests that failed on timeout.
- **Browser tests without a ready test stand fail immediately, not after a minute on each.** `standTest(base, { stack })` checks the stand before the first test even
  without `globalSetup`. If a neighbour service in the lane never came up, each worker fails one test that names that service, and the run stops with code 130.
- `killBrowsers` stops only the browsers left without their run. Before, the end of one e2e run closed the browser of a neighbouring one.
- The stand port is taken by a foreign process — the error names the PID and command of that process before the build, instead of advising `test:down`.
- The stand is also rebuilt after an edit of `test/stack.ts`: `env` from it is baked into the build, and before, an edit went unnoticed. `test:down` also stops
  a build that has started.
- `BUN_RUNTIME_TRANSPILER_CACHE_PATH` from the environment reaches the stand. The `oven/bun` image and the lane turn off the transpiler cache with this key, but the stand
  server did not see the key and wrote megabytes to disk on every start.
- **The menu no longer gets in the way of the first screen.** Nuxt fetches the code of pages for all visible links as soon as the menu appears, and it travelled mixed with the data
  of the page itself. Now this starts three seconds after the first screen, and a click waits for nothing. Nothing to change in the project; a test that
  waits for the preload of a link that has appeared will see it three seconds later.
- **A click without a connection no longer crashes the tab.** When the page code did not arrive, the tab opened the page with a full load without asking whether the server responds, and without a network
  a white screen was left of the portal. Now the tab and everything typed stay in place, and on Nuxt UI «Страница не открылась» pops up with a
  «Повторить» button. Without Nuxt UI, say it yourself: the window event `app:page-unreachable`.
- **A preload did not arrive: the tab no longer reloads.** After a rollout the previous code is no longer on the server, and the tab refreshed in place
  together with everything typed. Now a click opens the page of the new build. Move a test that waited for such a reload to a click.
- **Safari: a page refreshed halfway no longer stays under «Загружаем страницу…».** The failure of the previous page's loads arrived in the window of the new one, and
  the new one took it for its own.
- **Sign-in: the page opens immediately after the last digit of the code.** The form fetches that page's code while the person is looking for the email.
- **After a rollout the tab downloads only what changed.** Export names in browser chunks are full: an edit to three of the application's pages renamed
  4 files out of 134, where it used to be 107. The price is a first open heavier by 0.5–3 %, and the sign-in page by 1–4 KB brotli: if the weight budget turned red, raise it
  by that share. If people mostly visit you once each, bring the short names back, [docs/defaults.md](docs/defaults.md).
- **Chunks from the CDN are about 15 % lighter.** `publish-assets` and `publish()` put the `.br` copy from the build into the bucket under the name of the file itself, with
  `Content-Encoding: br`, instead of leaving the CDN to compress it on the fly. With `compressPublicAssets: false` there are no copies, and files are served as before: in a project with a CDN, remove that
  line. Your own script that takes a chunk from the bucket must understand `br` (`curl` — with `--compressed`). `storage.put` and `storage.touch`
  accept `contentEncoding`, `storage.head` returns it. **Do not roll back from such a bucket to a previous image:** 3.7 extends the life of a chunk while losing
  its `Content-Encoding`, and in two weeks the styles and code stop being readable. Roll back with a new rollout of the previous code: it uploads the chunks again.
- **The HTML of every page is 6 KB lighter, 0.8 KB in brotli:** the scripts the package inserts into the markup are minified at build time.
- **New: `firstScreenTest` from `/test/e2e`: how much the first screen weighs and how many times in a row it waits for a response.** The browser does the counting, so it shows what
  `criticalPathBudget` did not see: code the page requests itself, icons, fonts, an extra request before the page, and files served without
  compression. It is red if the weight of code, styles or fonts moved from the accepted value by more than 4 KB — in either direction — or the number of waits changed.
  What to do: create `test/e2e/first-screen.spec.ts` with the sign-in page and one or two behind it, accept the numbers with the command from the failed test and
  commit `test/first-screen.json`. The previous budget works as before and will be removed in the next major.
  [docs/tests.md](docs/tests.md#first-screen--firstscreentest).
- **New: `measureFirstScreen(page, адрес, селектор)`: the same measurement on its own, including on a live address.** `bun scripts/first-screen.ts
  <address> <selector>` from a checkout of the package shows how much extra arrived compared with brotli 11: the test stand does not see compression lost at the gateway or CDN.

## 3.7.1

- **`useSelectSearch`: typing a name and immediately pressing Enter no longer picks the wrong record.** While the response to the typed text was on its way, the list held
  the previous results with the first row highlighted, and Enter took it: the person searched for one and another ended up in the form. Now until the response neither Enter nor a click
  selects anything, the list stays open, and with the response its first row is highlighted. The list looks the same, nothing needs changing in the project. If you build
  your own options from `items`, preserve `onSelect`: `{ ...item, disabled }`.

## 3.7.0

- **A server failure no longer looks like «ничего не найдено».** If a read through `createQueryClient` or `useSelectSearch` failed and the page says
  nothing about it — a strip «Не удалось загрузить данные» with a «Повторить» button appears under `UDashboardNavbar`. If other reads succeeded — «Часть данных не
  загрузилась»; if the data is there but not updating — «Данные не обновляются с 12:40». The module mounts it itself. The strip is silent about a failure the page showed through
  `failureText`; for your own wording that bypasses it — `meta: { ownFailure: true }` on the query and `ownFailure: true` on the select, otherwise it will be said
  twice. Mark an unimportant read that is on every page (menu, counter) the same way. A shell without `UDashboardNavbar` needs its own strip, and the
  new guard `readNotice` enforces this. [docs/errors.md](docs/errors.md#strip-about-a-failed-read).
- **`watchSession`: `unavailable` arrives only for the person's own actions,** not for reads. The strip reports those, and it rereads by itself, so
  the «Сервис недоступен» notification would pop up on every one of its attempts. Move a test that expected it on a `GET` to a write.
- **Your own classes in `app.config.ts` no longer silently override the factory ones.** A project set a color for the list in `select.slots.content` — and lost the width that
  the package had set. Now the factory classes are in the themes of Nuxt UI itself, and it merges them with yours, and in a conflict yours wins. Remove factory values
  you repeated in your own config. If you removed a factory class by not repeating it, write the opposite class: your own `dashboardGroup.base` without a bottom
  padding now requires `pb-0`.
- **`USelectMenu` and `UInputMenu` with `virtualize`: long names no longer overlap the next row.** Wrapping, factory since 3.6.0, is
  turned off there: such a list assigns row height rather than measuring it. Remove your own fix made for this.
- **`createRedisClient`: a command no longer hangs when Redis goes completely silent.** New connections are silent too — ioredis put the command aside for a retry and never
  answered. Now after 8 seconds it answers with a failure. For commands that wait longer (`BLPOP`), set `commandTimeout` together with
  `socketTimeout`.
- **`useSelectSearch` does not request labels for a closed window.** If the value changed while `openRef` is false, there is no request; opening will read
  the label. A select that is on screen even with its list closed needs `immediate`.
- **`/sessions`: under sign-in «как», other devices are view-only.** `revoke` and `revokeOthers` answer 403; remove your own such check. For
  the name and photo endpoints — `assertOwnVisit(event.context.session)`. Disable the buttons under someone else's sign-in yourself.
- **`CLOSED_AUTH_PATHS` also closes the `admin` plugin endpoints,** except sign-in «как» and exit from it: with them an administrator blocks, promotes and
  deletes people bypassing your rules. `/revoke-sessions` is closed too: from a sign-in «как» it signed the person out of all devices. `/revoke-other-sessions`
  does the same, so add `REVOKE_OTHER_SESSIONS_PATH` if you have not yet. `auth.api.*` on the server works as before.
  If you call such an endpoint from the browser, replace it with your own.
- **New guard `authLog`:** `logger.level` of `betterAuth`. With it every sign-in refusal is also printed as an error, and a typo in an address reaches
  Sentry. Remove the line: the default is the same `warn`.

## 3.6.0

- **A rollout no longer makes the tab download code in which nothing changed.** The release number was inside the entry file and a shared chunk,
  and on every rollout changed the names of almost all files. Now it is only in the page markup. The inline scripts for protection and early reporting are also
  inserted by the server: before, they were in the entry file as well. If you look for them in the markup, the attribute is now `data-nuxt-stack`, not `data-hid`.
- **The «Обновить» button no longer cuts off a save.** The package counts writes through `$fetch` and `fetch` itself: while at least one is in flight, `reload()` from
  `notify` answers `false`, and the page reloads by itself when that write finishes. If it failed, the page stays and `notify` is called again. You do not need to change
  anything of your own. Declare an upload through `XMLHttpRequest` and a pause between the steps of an operation in the new `isSaving`; remove the check for writes in
  `canReload`. Details — [docs/version.md](docs/version.md).
- **Sign-in: an unknown address is told the truth.** With `disableSignUp` Better Auth sends such an address no email but answers with success, and the form promised a code
  that would not come. `refuseUnknownEmail(ctx)` from `/better-auth` in the `before` hook, right after `codeQuota`, answers «Этой почты нет в портале…»;
  a blocked user is also answered immediately, without an email. Replace your own such check with it. Where the list of addresses is secret, do not install it.
  [docs/sign-in.md](docs/sign-in.md#unknown-address).
- **Sign-in: the code step survives the tab being unloaded.** The phone closes the tab while the person is in their mail, and the form asked for the address again. Now for ten
  minutes after sending it opens immediately at code entry. A test that requested a code and opened the sign-in page again will see the code cells, not the
  address: press «Другой email». In `useOtpSignIn` — `onSent` and `resume`.
- **`createQueryClient`: an edit that arrives during the first load is no longer lost.** vue-query attached it to the read in progress and considered
  the old response fresh: the screen held it until the next edit. Now after such a response it reads once more. Remove your own remedy for this,
  otherwise there will be three reads.
- **Nuxt UI, appearance. Show the owner:**
  - the lists of `USelect`, `USelectMenu` and `UInputMenu` grow to fit the longest name, but not wider than the screen, and what did not fit wraps.
    Your own `content` in the theme replaces the factory one entirely: remove the width from it;
  - the scrollbar is thin, in the muted text color, on everything that scrolls. Remove your own `scrollbar-*` and `::-webkit-scrollbar`.
- `UStepper` does not announce "Step 2 of 5" in English to the screen reader. Remove your own `stepper.slots.root` made for this.
- **`/storage`: `keyUnder(каталог, адрес)`.** `keyOf` says only "a file from our bucket". Check an address sent by the browser against the record's
  directory: it is later used for deletion, and someone else's address would erase someone else's file.
- Sentry tracing and debug-printing code no longer goes to the browser: the first file of the page is 2.3 KB lighter. Remove your own `define` made for this.
- The close button of a full-screen window and of the right-side panel keeps clear of the notch of a phone held sideways, together with the content.
- **`CLOSED_AUTH_PATHS` also closes `/update-user`.** This Better Auth endpoint writes `name` and `image` bypassing the project's checks. If you edit the profile through
  `authClient.updateUser`, create your own endpoint. Delete the previous picture only if it is in this person's directory: `image` in the database could have been
  sent by the browser.

## 3.5.1

- The Nuxt UI toast sits above the on-screen keyboard even when the phone has not scrolled the page to the bottom. Before, it stayed under the keys,
  for example on an iPad with a window open.
- A long window on a phone ends above the bar at the bottom of the screen instead of overlapping it. In landscape with the keyboard it gets almost the whole visible area.
- A page without the app shell (sign-in) on a rotated iPhone scrolls to the field: before, it stayed under the keys.
- The bottom drawer (`UDrawer`) sits above the keyboard. Keep the offset from the bar at the bottom of the screen yourself: `--safe-bottom`.
- In landscape in an iPhone tab, where less than 100 px is visible above the keys, the app shell no longer shrinks: the field hid under the header.
- The strip by which iOS colors the status bar lies under windows: on the black photo viewer it was visible as a gray line.

## 3.5.0

- **New: phone and tablet.** In a project on Nuxt UI the on-screen keyboard no longer covers the field or pushes the header off the edge; the app shell, windows, side
  panels and toasts keep clear of the notch and the bar at the bottom, and the status bar of the Home Screen icon changes color with the theme.
  Details: [docs/interface.md](docs/interface.md#phone-and-tablet). Check in your project:
  - replace `h-screen`, `100dvh` and `min-h-svh` in the app shell and windows with `var(--view-h)`, `env(safe-area-inset-*)` with `--safe-*`;
  - a manifest with `start_url` is needed, otherwise the icon opens the page it was added from;
  - if you already keep the offsets yourself: `stack: { mobile: false }`.

## 3.4.0

- **The sign-in page is lighter if the project has a single layout:** the default is `experimental.layoutChunk: false`. The page no longer downloads the menu and app shell for the sake of
  files shared with the layout: 13–28% less JS before first display. There are more files, and the total weight with background preloading is
  1–10% higher. Remove your own `layoutChunk` and your own `manualChunks`: the latter silently disables the setting. If you have a critical path budget, lower it. The order of
  layout and page styles may change: this matters if they conflict without `scoped`.
- `/tables/filter-bar`: a panel that the project removes with `v-if` together with the last chip no longer throws «Cannot read properties of
  null». The `v-show` workaround can be removed.

## 3.3.0

- **`useInfiniteRows`: new rows are inserted when the person has scrolled back to the top.** The «N новых» badge stayed up until it was clicked or until
  the next event.
- **Guard `playwright`: one browser version for everyone.** `@playwright/test`, `playwright` and `playwright-core` must be exactly the version the package has (now
  1.66.1), in the root and in your own packages. When a new one is released, the package takes it first; update Playwright in the project only after that, together with the package version.

## 3.2.1

- `/tables/filter-bar`: the number and text editor is loaded when such a filter is opened. A page where all filters are lists does not download the number field.

## 3.2.0

- **New: `/tables/filter-bar`: `FilterBar`**, a filter panel above the table on Nuxt UI: `<FilterBar :filters="filters" />` over `useFilters`.
  Replace your own mega filter with it. `data-testid` `mega-filter-add`, `mega-filter-option-<key>`, `mega-filter-value-<key>-<value>` and the class
  `mega-filter-token` on the chip are the same as before. If the server does not know period tokens, set `presetAs="days"`. `@internationalized/date` is needed.
  The period and amount label on the chip is now in Russian format: `01.12.2026`, `1 000`. Details: [docs/tables.md](docs/tables.md#filter-bar).
- **New: `/tables/sortable-header`: `createSortableHeader`**, a `UTable` header with sorting from `useListAddress`. Replace your own
  `useSortableHeader`; for an icon instead of a word, add the column name as the fourth argument. The header is a `UButton`: fix tests that look for the icon
  by tag.
- **New: `/money`: `formatByn` and the Belarusian ruble sign.** `css: ['@mttzzz/nuxt-stack/money/byn.css']` in `nuxt.config.ts` and the class `byn` on
  the element with the amount: the sign is shown instead of «BYN», while «BYN» is still what gets copied. Details: [docs/money.md](docs/money.md).
- `/forms/dispute`: the «Новый вариант» line is a `UAlert` instead of its own markup: no stripe on the left, the value is not bold. Fix a test that looked for words in
  `.dispute`. A `UAlert` stub in component
  tests needs `actions`: the buttons are there now.
- `useSelectSearch`: `hasMore` means exactly `initialLimit` came back, only search will find the rest. Say so under your list.
- Home, End, PageUp and PageDown in `UInputNumber` move the caret instead of setting `min`, `max` and ±10. Remove your own interception of these keys.

## 3.1.0

- **`/sign-in/form`: the code from the email is offered immediately.** macOS showed the «Заполнить код из Почты» suggestion only after a click outside the cells and
  back: it does not count a cursor placed by a script after the server's response. Now the cursor is placed within the press of «Получить код», and a click on an empty
  spot of the page calls up the suggestion again.
- **`/sign-in/form`: the address is remembered.** After sign-in it is filled in and selected next time, and the field is named as a login for password managers.
- For the sign-in test: the code cells appear on the page together with the request, before the server's response, but transparent. Wait for the words «Код отправлен»:
  focus is now in the cell before the response. A screenshot of the sign-in page taken twice in one browser will show the filled-in address.
  The code form has a second `input[type="email"]`, a hidden login for the password manager: find the address field by its label.

## 3.0.1

- **`UInputNumber` no longer swallows the decimal point.** In a locale with a comma (`ru`) the field silently rejected the point and appended the following digits: `12.50`
  became 1250, a pasted `1234.56` disappeared. Now the point becomes a comma, and when pasting both `1 234.56` and `1,234.56` are accepted. A pasted
  `1.500` is not guessed: it is both one and a half thousand and one and a half, so the field stays empty. The native `<input type="number">` accepted both notations, so
  it can be replaced with `UInputNumber` only starting from this version.

## 3.0.0

- **Removed: `/sentry/alerts`: `defineSentryAlertHandler`.** The package no longer receives Sentry alerts. In your project delete
  `server/api/sentry-alert-webhook.post.ts` (the build fails with it), its tests and its line in the list of endpoints open to guests, `sentryWebhookSecret` in
  `runtimeConfig` and `NUXT_SENTRY_WEBHOOK_SECRET` in `.env.test` and the lane. Delete the secret in production last, after the rollout. Remove the bot token and chat
  only if the project sends nothing else through `/telegram`. Sending errors to Sentry and the tunnel did not depend on the endpoint.
- **`UTooltip` tooltips are a narrow column.** The stock one is written as a single line with no width limit, and long text stretched across the whole screen. Now it is
  no wider than 256 pixels, with line wrapping; short ones look as before. There is nothing to configure. Your own `content` and `text` in `ui.tooltip.slots`
  (`app.config.ts`) replace the default ones entirely: remove them or repeat `h-auto min-h-6 max-w-64` in `content`. After upgrading, replace
  `title` with `UTooltip`.
- **The mouse wheel does not change a number** in a focused field, neither in `UInputNumber` nor in `<input type="number">`. The page scrolls, focus stays,
  there are no `blur` or `change` events. Remove the `UTheme` with `disableWheelChange` around `UApp` and your own `number-wheel.client.ts` plugin; keep the tests for the wheel.
- [Интерфейс — компоненты Nuxt UI](docs/interface.md): what to replace your own with, pitfalls, agreed exceptions.

## 2.6.0

- **New: `/forms/dispute`: `EditDispute`**, a line under an edit form field. If both the person and someone else changed the field, the new
  value is visible under it, «Взять» puts it in, «Вернуть мой» brings back what was typed. Before, the rejection only said that the field had been changed. Put the line under
  every field of forms on `useEditForm`; for someone else's `id` provide words through `text`. Details: [docs/forms.md](docs/forms.md).
- `useSelectSearch`: `labelOf(value)` is the label of a value without selecting it; what is not in the results it fetches additionally. For `text` of `EditDispute`.
- `useEditForm`: `disputes`, `take`, `restore`: the same for your own presentation. If a colleague restored the previous value after the rejection, «Сохранить» goes through
  immediately.
- **Guard `imgproxy`, if it reads the bucket over `https://`:** production needs `IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES: 'true'` and
  `IMGPROXY_MAX_REDIRECTS: '0'`, not `'false'`. From inside the cluster the DigitalOcean Spaces address is private, and with the ban imgproxy returned 404 for every
  photo. It still will not read anything foreign: the source is one bucket, redirects are off. For `s3://` the rule is unchanged.

## 2.5.0

- **New: `/forms`: `useEditForm`**: an edit form sends only what was changed, merges fresh data with what has been typed, and the person learns of someone else's edit to the same field before overwriting it. Replace your own solutions, and forms that send the whole record, with it. Details: [docs/forms.md](docs/forms.md).
- **New: `assertNotStale` and `staleRecordError`** in `/errors/server`: 409 `STALE_RECORD`. Delete your own copies.
- **New: `updateSessionUser`** in `/access/client`: your own profile edit is visible immediately, before `/get-session` responds.
- Log and Sentry events: `token=…`, `password=…` are hidden in your own text too, outside a URL.
- An unhandled promise rejection is one log record instead of three: the Sentry SDK printed the two extra ones. A project with its own server entry needs `captureProcessErrors`, otherwise such an error is visible only in Sentry.

## 2.4.0

- **New: `stack.sentry.client: false`**: server errors only, for a site without JavaScript: no script in `<head>`, no tunnel and no `@sentry/vue`. How to set up such a site: see [README](README.md#site-without-javascript).
- `@sentry/vue` is an optional peer dependency. With browser Sentry it is still required, and without it the build fails with an explanation.
- The `checkScripts` guard expects `@mttzzz/vue-typecheck` `v0.3.1`: on Windows the previous one found no `.vue` files at all and was green. Raise the version.

- Log and Sentry events: a key, token and signature in URL parameters are hidden in your own text too (`GET https://…?api_key=… failed`), not only in `$fetch` errors.
- `stack.deployGuard` behind a CDN: a tab that could not reach the CDN and runs from its own address survives subsequent rollouts too. Previously each one gave it a 404 and a reload, and what had been typed was lost. The server gets the previous chunk from the CDN itself, nothing to configure; a pod with its own `networkPolicy` needs access to the CDN.
- An unhandled process error (`[unhandledRejection] …`) is also one line without secrets: previously it was printed bypassing the scrubbing. A project with its own server entry: `captureProcessErrors` from `/server/process-errors`.
- `publish-assets`: no connection to the storage (a DNS failure on the runner): the upload waits for it up to 5 minutes instead of failing the rollout after a second.
- `test:down`: `test:server` exits with code 0 even if the server was stopped before it.

## 2.3.0

New guard rules; on production the log and Sentry events change.

- **A secret is also hidden by field name**, in the log and in Sentry events: `token`, `password`, `secret`, `authorization`, `cookie`, `apiKey`, `otp` and compound ones (`accessToken`, `x-api-key`, `SMTP_PASS`), including inside a JSON string, and the password in an address `postgresql://user:пароль@host`. Previously they were visible. An empty string is still visible: it tells you "the token is not set".
- **A database row in a Postgres rejection** is hidden: in `detail` it writes the whole row (`Failing row contains (…)`), and in the sessions table that includes a live token. Column, table and constraint names are visible: `Key (email)=([Filtered]) already exists`.
- **Production log: any `console.*` is one line and without secrets**, not only the logger. h3 and Better Auth print an uncaught error themselves, in dozens of lines and in full. Works where `stack.sentry` is enabled. Fix a test of the built server that searches such output line by line.
- **Guard `checkScripts`: `lint:vue`**: `vue-typecheck lint -p .nuxt/tsconfig.app.json`, in pre-push after `typecheck`. `bun lint` does not run type-aware rules in `.vue` and says nothing about it: nobody saw a forgotten `await` in a component. Raise `@mttzzz/vue-typecheck` to `v0.3.0`, add the command and go through the findings: this is page code, so put your changes through a full run.
- The `dockerfiles`, `migrationJob`, `bunVersion` guards understand a project without `Dockerfile.host` (`build_mode: docker`): they check `Dockerfile` and `.dockerignore`.
- `deployWorkflows: { manual: 'почему' }`: the application is rolled out only by hand. The guard makes sure `push` has not come back.
- `oxlint.json`: the relaxations for tests apply in `*.test.tsx` too. Comments in it and in `oxlint.program.json` are in English. Update your copies.

## 2.2.0

New guard rules: the checks must be the same in all projects. After the update they will turn red in almost every project; production is not affected.

- **Guard `checkScripts`: lint, format and types with the same commands** and all of them before push. Copy `scripts` from [docs/checks.md](docs/checks.md), raise `@mttzzz/vue-typecheck` to `v0.2.1`, remove other linters and formatters.
- **Guard `lintConfig`: the base must be the shared `oxlint.json`, and the linter must see all the code**, tests and scripts too. Remove them from `ignorePatterns`; name third-party and generated code with a reason: `lintConfig: { ignored }`. Start with `no-floating-promises`, by hand, with `await`: your own helper without it is green no matter what breaks.
- **`lint:fix` without `--fix-suggestions`**: that flag hid a forgotten `await` under `void` and mutated the source object instead of a copy (`Object.assign` in `map`). Look through `void …` in tests, the autofix may have put them there. The migration order is in [docs/checks.md](docs/checks.md).
- **Guard `lintConfig`: the shared rules must not be weakened.** Restore a removed or downgraded rule, or name it with a reason: `lintConfig: { weakened }`.
- `oxlint.program.json` is an addition to `oxlint.json` for command-line programs and services without Nuxt: it allows `no-console` and `no-await-in-loop`.
- `oxlint.json` no longer enforces `oxc/no-map-spread`: the rule advised mutating the source object. Look through existing `Object.assign(item, …)` in `map` where someone else still needs the object: in the query cache, in a shared constant, in a test fixture.
- `oxlint.json` turns off, for tests and scripts, the rules whose violations are normal there. The lint itself will name the `oxlint-disable` comments that have become unnecessary.
- The server logger writes one record as one line in production: `[jobs] упало { queue: "mail", attempt: 2 }`, the error stack joined with `\n`, without the source code frame. Previously the log collector cut a record into lines, and its fields could not be found by the message. Fix a log query or alert rule that looks for a field as a separate line.
- `createCodeQuota({ db })`: a limit on emails with a shared counter in Postgres, for several pods without Redis. The table is created by the migrator step `codeQuotaSchema()` from `/better-auth/migrate`. With an in-memory counter each pod has its own limit.
- `/access/server` exports `refuseUnstorable(event, handler)`, for your own wrapper on top of `protect`: a null byte that reached Postgres gives 400, not 500.

## 2.1.1

- `/sign-in/form`: the code cells and the address field turn red only when the server rejected the code or the address itself. A dropped connection, a rate limit and a server failure are shown on a separate line under the field: what was entered is still valid. For your own form: `isEmailRejected` in `useOtpSignIn`.
- `/sign-in/form` checks the address by the same rule as Better Auth: it reports a trailing comma or two dots immediately, without a request.
- `/sign-in/form`: a refusal due to the limit says how long to wait at the address step too, not only next to the resend button.
- `/sign-in/form`: the title no longer has its letter descenders cut off when the font has long ones.
- `/access/server`: a null byte that reached Postgres from the body, the URL or a file name gives 400 «Недопустимый символ в запросе» instead of 500 and a Sentry event. Applies under `defineProtectedEventHandler` and `defineAuthenticatedEventHandler`.

## 2.1.0

- **New: `/sign-in/form`: the whole sign-in page** on Nuxt UI: address, code, refusals under the field, resend, return, light theme. From the project: the name or logo, the background and the client calls. Replace `signin.vue`, along with your own styles, address check and pause caption, with it. What changes for people: the code is submitted by itself on the sixth digit, below it is «Проверьте папку «Спам»» (`codeHint`), the reason for a refusal is under the field, not in a toast. For the page layout: `layout: false`; switch a session plugin that recognizes the sign-in page by its layout to `access: 'public'`.
- **New: `/mail/code-letter`: the email with the code**: subject, HTML and text, without dependencies. Replace your own template with it; if there are no other emails, `nuxt-email-renderer` is no longer needed.
- **New: `createCodeQuota` in `/better-auth`**: a limit on code emails per address, 10 per hour and 30 per day. The Better Auth limiter does not know the recipient. Hook it into `hooks.before`.
- `/sign-in`: an address that Better Auth did not accept (`INVALID_EMAIL`: a trailing comma, two dots) is reported as an error in the address, not as «Не удалось отправить код».
- `/test/component`: `mockNuxtRuntime` and the `stubs` file replace `nuxt/app` too, which libraries use; a `ref` to a component from `#components` leads to the one registered by the test.
- Details: [docs/sign-in.md](docs/sign-in.md).

## 2.0.3

- `/operations`: when the endpoint passed `body`, the length of the real body is not written to the database: it can contain a secret.
- `/tables`: changing the search, sort or filter from the end of the list no longer immediately requests the second page too.
- `/sessions` also works without the Better Auth `admin` plugin: the `impersonatedBy` column is optional.
- `/sign-in`: `useOtpSignIn` returns `digits`, the code as numbers. **Give `UPinInput` `type="number"` and `v-model="digits"`**: without this the phone opens
  a letter keyboard, and a pasted «012 340» loses the last digit.
- Sentry: the session mark for Release Health is sent once per page load, not on every change of the address, including search and filter changes. There will be noticeably
  fewer requests to the tunnel; the number of sessions in Release Health will drop, this is not a loss of people.

## 2.0.2

- **`/access/server`: someone who left «войти как» and signed in again is no longer thrown back to the sign-in form.** A late request with the old cookie got
  a 401 along with its deletion, and that erased the new one. Now the wrappers' 401 carries no `Set-Cookie`; a dead cookie is removed by `/get-session`. Renewal
  of a live session is sent as before. Fix any test that expects the cookie deletion in the 401 of its own endpoint.
- The package has declared `sideEffects`: importing one function no longer pulls the whole part into the build. `clearListCache` at application startup used to bring
  the rows, the filters and the select's search into the entry.
- `/tables`: after a filter change, a hung request of the previous selection holds up the new one for no more than 3 seconds; before, up to 20.
- `/tables`: `suspendInvalidation(ms, { drop: true })` discards the echo of your own edit instead of deferring it.
- `/tables`: an empty toggle (`?status=` in the address or `''` from the page) means "all", it is not sent in the request.

## 2.0.1

- `/operations/client`: the tab forgets the key 10 minutes after the last attempt. Before, the same action an hour later (sending «ок» to the chat again)
  got the response of the previous one if that response had not reached the tab: the person saw «готово», but the action was not performed.
- `/operations`: `runOnce`, `runOnceInTransaction`, `replayOperation` and `operationKey` accept both a `nuxt/server` event and one assembled by hand in a test.
- **`/sessions`: `revoke(user, current, id)`**: the second argument is now `event.context.session`. `revoke` and `revokeOthers` from an already ended session
  answer 401: with `session.cookieCache` it still passed the endpoint wrapper for up to 5 minutes and could end the person's live sessions.
  In [docs/sessions.md](docs/sessions.md) a ban ends sessions from the `user.update.after` hook (after `banUser` the list is already empty), and you must call `endImpersonated`
  according to the permissions of the new role, not on the mere fact that the role changed.
- `/sessions/device`: the iOS version for Edge is full; the in-app browsers of Instagram, Facebook and Google are named, without a version.
- `/version`: an error shown by a `<NuxtErrorBoundary>` block no longer reloads the tab: what had been typed next to it was lost.
- `/query`: a page opened already without network rereads what failed once the network is back.
- `/errors`: `describeFailure` does not lose `details` and the words of a refusal thrown in the same process (`createAppError`, `createError`).
- `/lists`: `runSelect({ query, user }, options)` is a select for an endpoint with its own wrapper, like `runList`; `dayBounds({ from, to }, zone)` gives the filter days
  as instants `[from, to)` for a service that filters on its own.
- `/tables`: in lists with `strategy: 'offset'`, a row at the boundary between pages no longer disappears when the list was refreshed while the next page was on its way.
- `/live/redis`: a short Redis disconnect no longer creates an event in Sentry. A long one is reported by the Redis client.
- The 404 text for an unknown `/api/**` is also understandable to an external system that got the address wrong. The code `ROUTE_NOT_FOUND` is the same.
- `/test/unit`: `allowDatabase({ direct: 'хост:порт' })` also opens to the test file the direct database address, bypassing the pooler, for roles that the test creates itself.
- `/test/component`: `/tables` and `/operations/client` also get `$fetch` from the `stubs` file, as from `mockNuxtRuntime`.

## 2.0.0

Eleven new parts instead of copies in the projects. A new subpath that has not been imported changes nothing.

**Changes on its own, without a single line in the project:**

- an app in a frame stops opening until `stack.headers.frameAncestors` is set: the security headers are enabled immediately;
- the app's `$fetch` no longer retries requests;
- an unknown `/api/**` answers 404 instead of 200 with HTML;
- the package polls the build, not Nuxt;
- static assets are compressed, and the new guards may turn red;
- the request session got an `id`: the `SessionRead` type requires it, add `session.id` to the fakes in your tests;
- a Redis command with no response for 5 seconds drops the connection (`createRedisClient`): `BLPOP` and `XREAD BLOCK` need their own `socketTimeout`;
- shutdown waits for work left through `event.waitUntil`.

### Factory settings, headers, linter and new guards

- **New: factory settings.** The module itself sets the `bun` preset, turns off server auto-import, adds `modules/**` to `nitro.ignore` and `bun`
  to `builtinModules`, compresses static assets and scans for icons in `.ts`.
  - What to change: remove from `nuxt.config.ts` whatever repeats these values.
  - Those who did not compress static assets now do; if that is not wanted, set `nitro.compressPublicAssets: false`.
- **New: security headers, enabled immediately** (`stack.headers`).
  - **Set `headers.frameAncestors` for an app in a frame, otherwise it will stop opening.**
  - Your own middleware, plugin or `routeRules` with these headers are no longer needed; while they exist, they take precedence. **If what you remove
    is stricter than the package's, carry the strictness over in the same commit:** if you had `DENY` or `'none'`, set `frameAncestors: ["'none'"]`, and keep HSTS with
    `includeSubDomains; preload` as your own header: the package sets it without them.
  - Your own `Content-Security-Policy` without `frame-ancestors` will get a second one, with only that: the browser enforces both.
- **New: shared linter config** `oxlint.json` for `extends`.
- **New: guards** `mutationFrames`, `iconNames`, `emailCase`, `devSignIn`, `laneReset`, `manifestReload`, `formatConfig`.
  - `mutationFrames` is enabled by a setting; the rest work immediately and may turn red: fix it or use `{ skip: 'причина' }`.
  - `laneReset`: add the reference blocks to your own `lanes/db-reset.sql` rather than replacing the file with them: your blocks would be lost.
  - `laneContract` looks for bot tokens not only in `.env.test` but also in `runtimeConfig` and the `server/` code: in the lane's `[env]`, blank out any token it finds
    or name it in `laneContract.telegram` with a reason.
  - `emailCase`: replacing the unique index on `email` with one on `lower(email)` will break `on conflict (email)`; the old index with
    `check email = lower(email)` passes. It does not count a partial (`.where`) or composite index: for uniqueness among non-deleted rows, set `{ skip: 'причина' }`.
- `lintConfig` understands `extends`; with it, it requires `env`, `ignorePatterns` and `reportUnusedDisableDirectives` in the config itself.
- `serverImports` does not require `nitro.imports.autoImport: false` from a project with this module.

Details: [docs/defaults.md](docs/defaults.md).

### Request errors and the vue-query client

- **Behavior change: the app's `$fetch` no longer retries requests** (before: GET once on a dropped connection, 408, 409, 425, 429, 500, 502–504).
  Wrap reads outside vue-query that relied on this retry (tables, feeds, reference lists) in `retryRead`; your own `retry: false` in `queryFn`
  can be removed. Also look for reads with `retry: false` in the vue-query settings (`useQuery`, query factories): only `$fetch` retried them, now
  nobody will. `useFetch` and `useAsyncData` of a server-rendered page were also left without a retry, and there is nobody to retry for them:
  put `retry: 1` back into the call. To leave things as they were: `stack.keepFetchRetry: true`.
- New: `/errors`: `describeFailure`, `createFailureText`, `MalformedResponseError`, `timeoutSignal`, `NETWORK_ERROR_MESSAGES`. Replace with them
  your own parsing of `$fetch` errors (`getFetchErrorMessage`, `classifyFetchError`, `getAppError` in the browser). What will change on screen:
  - technical strings (`[GET] "/api/…": 503`, `Failed to fetch`, `Validation failed`) are not shown, `fallback` is reachable again;
  - English server text without a `data.code` mark is not shown; translate your own texts of this kind;
  - a POST without a response says «неизвестно, выполнилось ли действие», not «ошибка»;
  - status 500 is not made up on a dropped connection: a failure without a response has no `status`;
  - the words of your own `throw new Error('…')` in Russian are shown (the kind remains `bug`, such an error goes to Sentry as before): replace any `catch` that uses
    `error.message` with `failureText`, and write internal texts not meant for a person («плагин ещё не выполнился») in English;
  - cancellation (`aborted`, without words) is only by the request's aborted signal. A bare `AbortError` is treated as a dropped connection: check your own cancellation mid-response,
    `navigator.share` and the file dialog yourself (`signal.aborted`, `error.name`) before `failureText`.
- New: `/errors/server`: `createAppError` and its family with the previous signatures, `conflictFromUnique`. In your code, change only the import. Differences from the copies:
  - the error is `HTTPError` from h3 (it was from `createError`): `statusCode`, `message`, `data` are in place, the body is the same. In a bare `bun test` the
    `nitro/h3` wrappers return the text and code, not `unhandled`;
  - `cause` is exactly the error passed in, or `undefined`; `statusText`, headers and `unhandled` of the cause are not taken into the response;
  - `internalAppError` puts the original error into `cause`: in Sentry it is visible as linked;
  - `createAppError` does not make up a `code`; in the signature of `unauthorizedAppError` the message is optional.
- New: `/query` (requires `@tanstack/vue-query`): `createQueryClient`, `shouldRetry`, `retryRead`, `readAfterWrite`. Replace your own
  `query-client.ts` with it. What will change:
  - a write without network fails immediately instead of waiting and going out on its own;
  - a read without network also fails immediately, without `isPaused`: switch the «нет сети» panels to `describeFailure(error).offline`; when the network
    is back, what failed is reread on its own (`refetchOnReconnect`), fresh data is not touched;
  - remove your own `refetchOnReconnect`: the package does not accept it from `defaultOptions`, and `false` in an individual `useQuery` will leave a read that failed
    without network in error forever;
  - `staleTime` and `refetchOnReturn` must be set;
  - the pause between retries gets a 50–100 % spread, and a request timeout is retried, just like a dropped connection.
- Size in brotli without `vue-query`: `/errors` about 1.4 KB, `/query` together with it about 1.9 KB.

Details: [docs/errors.md](docs/errors.md).

### New version in the tab and unknown `/api/**`

- `/version`: `useNewVersion({ notify, canReload? })` and `whenBuildChecked()`. Its own build polling instead of Nuxt's: Nuxt's died on the first
  network failure. The toast and the reload happen only when all pods already serve the new build; after an error, only broken rendering triggers a page reload, not a
  failed request, and it checks the pods immediately. About 2.8 KB brotli in the entry, together with the failure parsing from `/errors`.
- The full load on a navigation after a rollout happens when the previous page is already unmounted: a page with unsaved changes no longer asks twice, and
  the new page does not request data in the old document.
- An unknown `/api/**` and a wrong method on an existing path return a JSON 404 `ROUTE_NOT_FOUND` instead of a 200 with HTML. `guestAccess` does not bypass this endpoint.

What to change in the project:

- Your own build polling, pod probes, `app:manifest:update` listeners with a toast or modal, and their tests: replace with `useNewVersion` and delete. The hook
  is still called when the pods have converged on the new build.
- `experimental.checkOutdatedBuildInterval`: the package no longer reads the interval, remove the line with it (and the `false` for dev). Keep the `false` for prod
  until you have passed `canReload`: without it the full-load navigation will turn on.
- Delete your own `server/api/[...].ts` (or `[...path].ts`) that only responds with 404: the package's response code is `ROUTE_NOT_FOUND`, fix the tests and the client that
  expected yours.
- Tests that expected 200 or HTML from an unknown `/api/**` now get 404.

Details: [docs/version.md](docs/version.md).

### Sign-in by code

- `/sign-in` is new: `authCall` (a Better Auth call that does not throw and does not pass a failure off as success) and `useOtpSignIn` (the sign-in-by-code form).
  They replace your own copies: a network drop at the code step no longer leaves the button spinning, and the English texts and the toast with `Failed to fetch` go away.
  The look of the form remains yours.
- `/access/client`: `definePageMeta({ access: 'public' })` is a public page; `signInRedirect(to)` reads this itself. `required` works
  as before and takes precedence. Replace your condition that is based on the layout or the address: mark the public pages (and the sign-in page, if your session
  plugin also decides by this flag) and remove the second argument.
- `stack.access.publicPages`: public addresses of pages added by modules.
- The `publicPages` guard: a list of public pages with reasons. While no page is marked and there is no setting, it is green; once you have moved to
  `access: 'public'`, name them in `stackGuards`.
- **Return to `/api/…` after sign-in** (`/access/client`): the tab goes to the home page, and when it is shown, the browser opens the address. Previously, on
  a file response it stayed on the sign-in page, and a refresh downloaded the file again. Remove your own workaround (`external: true` for `/api/`).
- A page with both `access: 'public'` and `ability` is an error.

Details: [docs/sign-in.md](docs/sign-in.md).

### Sessions and devices

- **New: `/sessions`** — `createSessions`: a list without tokens, revocation by `id` (someone else's is 404), "sign out on other devices", the end of all sessions on ban and
  deletion together with the "sign in as" (impersonation) sessions opened by this person, a device limit and a single `onEnded` for sockets.
- **New: `/sessions/device`** — `describeDevice(userAgent, platformVersion?)`.
- **New: `CLOSED_AUTH_PATHS` and `REVOKE_OTHER_SESSIONS_PATH`** in `/better-auth`: `/list-sessions`, `/admin/list-user-sessions` and revocation by token return
  404 via `disabledPaths`.
- What the project should change:
  - replace your own list and revocation endpoints with `createSessions`; change the page so that it revokes by `id` and recognizes its own session by `current`, not by token;
  - move revocation by token in your own code (`auth.api.revokeSession`) and frames that name the token to the `id` from `onEnded`;
  - `disabledPaths: CLOSED_AUTH_PATHS`, and `REVOKE_OTHER_SESSIONS_PATH` one release after the move to `revokeOthers`;
  - after a ban or deletion call `endUser`, after writing a role without the right to "sign in as" another user (impersonation), call `endImpersonated`;
  - in `onEnded` close the `session:<id>` sockets from the list and the `user:<userId>` channel (after `banUser` and deletion the list is empty), and for sign-out and Better Auth
    endpoints do the same from the `databaseHooks.session.delete.after` hook; code 4000, not 4401: otherwise a response that deletes the cookie can erase the one just
    set; with several pods, use the bridge's `close` (`createLiveBridge` from `/live/redis` or your own): `live.close` acts only on its own pod;
  - with `session.cookieCache`, check the session row in the database in the socket's `authorize`, otherwise a revoked session gets a socket with no expiry;
  - replace your own User-Agent parsing (and `bowser`) with `describeDevice`: `null` instead of «Неизвестный браузер», `kind` instead of `deviceType`, there is no icon,
    the browser version has no trailing zeros, and Windows and macOS without a client hint have no version number;
  - delete your own middleware with `Accept-CH`.

Details: [docs/sessions.md](docs/sessions.md).

### Server-side lists

- New: `/lists` (requires `drizzle-orm` and `zod`) — `defineListHandler`, `runList`, `parseListQuery`, `encodeCursor`, `decodeCursor`,
  `defineSelectHandler`, `searchWhere`, `containsPattern`, `enumArray`, `idArray`, `boolArray`, `intFilter`, `dateRange`, `dateRangeWhere`.
  Replace your own infinite-list helpers, cursor, filter parsing, search and select factory with them, together with their tests. What changes in the calls:
  - `idColumn` → `id`, `sortable` → `sort`, `filterSchema` → `filters`, `defaultLimit` → `limit`; `scope: { viewAllPermission, where }` →
    `scope: (ctx) => SQL | 'all' | undefined`;
  - `extractCursor` is removed: spread `ctx.columns` into the select; `keysetFilter` and `scopeFilter` → `ctx.where(…)`, for the counter use `ctx.countWhere(…)`;
    `skip` is now always a number;
  - `nullsLast` is removed: empty values are determined by `column.notNull`, and always go at the end; a column from another table needs `nullable`; time columns need
    `precision: 3`;
  - **recreate the indexes with `nulls first` / `nulls last` on `NOT NULL` columns**: the query no longer uses them. A column with `NULL` that is
    sorted in descending order needs `desc nulls last` (the previous default was `nulls first`). Searching for `nulls` does not find
    all of them: `.desc()` in the drizzle schema creates `DESC NULLS LAST` on its own;
  - date filters: instead of `applyDateRange` / `buildDateRangeWhere` use `dateRangeWhere` with a mandatory `kind` on each column. Only
    `YYYY-MM-DD` (a time in `dateFrom` is 400); pass preset bounds on a time column as `Date`, on a column without time as days
    (`presetDays`): a `Date` there is an error. **Where a day was counted in UTC and is now counted by time zone, selections and sums will change**;
  - numbered pages (`mode: 'page'`) open up to offset 10 000, beyond that 400 `TOO_DEEP`: for large lists set `maxDepth` on
    the sort, build the «в конец» button from `lastPage` in the response;
  - `numeric` and `bigint` in `mode: 'number'` can be sorted by cursor (the value is taken as text); `bigint` ids above 2^53 only with `mode: 'bigint'`
    or `'string'`;
  - `allEnumValues` is not needed (`enumArray` takes an array), `boolString` → `boolArray`, `intRange` → `intFilter`;
  - selects: `findItems` / `mapItem` / `findSelectedItems` → `table`, `id`, `search`, `scope`, `toItem` (or `load` / `byIds`); `selectedId`
    is no longer read, send `selectedIds`; what is selected by id now goes through permissions; the default size is now 20; wherever you had 100 or 200, set
    `limit`; garbage in `limit` gives the default size and a number outside 1–200 gives the nearest bound, not 400 (fix tests that expect 400); other
    address parameters must be passed through `filters`;
  - failures: 400 `INVALID_QUERY` and `TOO_DEEP`; an invalid cursor or offset gives the first page, not 400.
- The cursor format is unchanged. A tab open during the rollout may, on a list with empty values, skip rows until the list is reloaded:
  they have moved to the end.

Details: [docs/lists.md](docs/lists.md).

### Tables and filters on screen

- New: `/tables` — `useInfiniteRows`, `clearListCache`, `useListAddress`, `useFilters`, `parseFilter(s)`, `serializeFilter(s)`,
  `filterLabel`, `filterKeys`, `foreignQuery`, `useListScroll`, `useSelectSearch`; `/tables/date-presets` — `DATE_PRESET_VALUES`,
  `DATE_PRESET_LABELS`, `isDatePreset`, `presetDays`, `presetBounds`. Weight in brotli (without Vue): the whole subpath is 7.4 KB, rows only 3.2 KB,
  filters only 4.3 KB, presets 1 KB. None of it gets into the application's entry until imported.
- What to replace in the project (together with the tests): `useInfiniteTable`, `useInfiniteTableQuery`, `useInfiniteTableRows`, `merge-head-page`,
  `infinite-table-cache`, `useMegaFilter`, `utils/mega-filter/*`, the type registry (except editor components), `mega-filter-helpers`,
  `date-presets`, `useAsyncSelectSearch`. What changes in the calls and behavior:
  - `useInfiniteTable({ endpoint, filters, … })` → `useFilters` + `useListAddress` + `useInfiniteRows`; `invalidateOn` and the socket stay in the project:
    on an event call `rows.refreshHead()` (during the quiet window after your own edit it is not discarded but waits for the window to end; in a hidden tab it is only
    remembered and read once on return, so remove your own visibility check);
  - `error` → `failure` (`Failure`, the text comes from `createFailureText`), «Повторить» → `retry()`; `loadMore()` stays silent after a failure;
  - `forceQuery` → add to the rows' `query`; `tz` goes there too; `sortWhitelist` → `sortKeys`, `tabs.key` → `tabKey`;
  - `updateSort` → `setSort` / `toggleSort`; `selectedRow`, `openDrawer`, `closeDrawer`, `loading`, `dimmed` belong in the project's view
    (from `status` and `stale`);
  - `useAsyncSelectSearch` → `useSelectSearch` with the same options; there are no `valueKey`, `labelKey`; `setSelectedByValue` fetches values outside
    the results and does not lose them;
  - a select's `modelValue` works in both directions: a value that arrives in the form later than the list gets selected by itself; `''` and `null` mean nothing is selected;
  - **opening (`openRef`) no longer erases the form value.** A modal that does not reset its own fields will open with last time's selection and
    an active button: check every modal with `openRef` and `modelValue` and clear the fields in it;
  - a select's `isInitialized` does not turn off on reopening and does not turn on upon failure: replace a watcher on it that sets a value with
    `modelValue`;
  - **selects no longer update on socket frames**: the results are not kept in the vue-query cache. Pass `openRef`, so that each opening reads
    afresh, and remove the select keys from the frame handlers;
  - only filters chosen by the person are remembered: following a link does not overwrite the memory;
  - a list endpoint that is not on `/lists` and has no `nextCursor` in the response is a single page;
  - there are no `combobox` filter types; your own types are not registered through a registry, the editor is chosen by `definition.type`;
  - **remembered filters will reset once** where the key was based on `route.path`;
  - «Назад» and a link to the same table replace the filters, search and sorting;
  - a removed filter with a `defaultValue` does not come back: an empty key appears in the address (`status=`). If you write the address yourself, use
    `filters.addressFilters`, and leave `apiFilters` for the request.

Details: [docs/tables.md](docs/tables.md).

### Live connection

- New: `/live` — `defineLiveSocket`, and `/live/client` — `useLiveSocket` (877 bytes in brotli without Vue). Replace your own socket endpoint, connection registry, limits, and the client on VueUse's `useWebSocket` with them. What changes:
  - session and permission refusal is an HTTP response before opening, not a close code after it; your own "could not read the session" codes are not needed;
  - the server closes a revoked session itself (`close(channel, { code: 4000, where })`) instead of asking the tab to do it with a frame: tokens have no place in frames;
  - after 4401 and 4403 the client calls `onRefused` and tries again every 30–60 s: the refusal is enforced by `authorize`, not by the close code;
  - `send` and `close` act only on their own pod. If there are several pods and you have no bridge of your own, use `createLiveBridge` from `/live/redis` (needs `ioredis`): after any break with Redis it closes the pod's sockets, and the screen is reread. A bridge with frame versions remains yours, and you must send the close command through it too;
  - new method `closeAll(code)` — close all sockets of the process;
  - pass the session id in `query` of `useLiveSocket`: a new session connects immediately, not after the refusal pause;
  - with the Better Auth cookie cache, `authorize` must check the session row in the database;
  - the package answers with `pong`: remove your own reply in `message`; to send something after it, use `onMessage`;
  - client frames beyond 10 in one go and one per second do not get through;
  - an `Origin` of another host gets 403;
  - session reading is taken from `defineSessionPlugin`, a blocked user gets 403.
- `/access/server`: `event.context.session` now has `id` — it is used to name the socket channel and to revoke the session. Add it to the session fakes in your tests.

Details — [docs/live.md](docs/live.md).

### Operation key

- New: `/operations`, `/operations/client`, `/operations/migrate` — the operation key: a repeat of a write gets the response of the first attempt instead of doing the work twice, including after a `reply` failure and a broken-off COMMIT. Needs `drizzle-orm`.
- To enable: an `operationsSchema()` step in the migrator (with a separate role for pods — `{ appRole }`), `createOperations({ db })`, in write endpoints — `runOnce` or `runOnceInTransaction` after the input check, with balance and stock checks moved inside `run`; in the browser — `const { run } = useOperation()` and `run('/api/orders', { body })`.
- Replace your own `useIdempotencyKey` on `crypto.randomUUID` with `useOperation()`: `randomUUID` is not available on `http`.
- The key is released only by success and by a refusal that the server marked as its outcome: a session 503, 401, 429 and a dropped connection keep it, and a form closed and opened again sends the previous one. Your own API client must return the response in the error (`error.response`), otherwise after a refusal the same action will repeat the refusal.
- An action for the tab is the method, the address with `query`, and the body: do not put what distinguishes actions into headers. A buffer, a stream, a `Blob`, a file slice and anything else that cannot be compared by content is one action only with the very same object.

Details — [docs/operations.md](docs/operations.md).

### Telegram and Sentry alerts

- New: `/telegram` — `createTelegram` and `callBotApi`. Replace your own `sendMessage` senders with it. What changes: sending has an overall deadline, a failure is visible in the log and in the `send` response, long text is not lost but truncated.
- New: `/sentry/alerts` — `defineSentryAlertHandler`. Replace `server/api/sentry-alert-webhook.post.ts` and its tests with it. Differences from the copies:
  - without the secret — 503 without an event (where there was a `throw` with 500, there was an event that came back as an alert to the same endpoint);
  - the signature and the 1 MiB limit are checked before the body is read; the signature is compared in constant time;
  - closing, archiving and assigning an issue no longer arrive as an alert: of the `issue` kind only `created` and `unresolved` are sent;
  - the response is `{ ok: true }` (where it was `{ success: true }`), Sentry gets it before Telegram does;
  - the link is taken from `web_url` or `permalink`; if neither is there, the message has the short issue number instead of a link built from the organization address.

Details — [docs/telegram.md](docs/telegram.md).

### Test kit

- `/test/unit`: unit test preload — no network, and a database only through `allowDatabase()`. **Replace your unit preload with `unitPreload()`**, leaving only your own environment in it. Attach it in the unit test script, not in `bunfig.toml`: from there it would close the network for integration tests too. Check:
  - files with a real database must call `allowDatabase()` and take the address from its response: the preload replaces `POSTGRES_URL`. Remove the "no database" skip (`describe.skipIf`) — without a database such a file now fails;
  - the database name ends in `_dev`, `_test` or `_w<N>`;
  - a test that reached Redis or the lane's storage over the network will fail: give it a test double or move it to integration tests;
  - `Bun.SQL` is closed too: a foreign address is refused, `Bun.sql` and a client without an address lead nowhere.
- `/test/component`: component test preload, Nuxt runtime stubs and `mockNuxtRuntime`. **Delete your own import parsing.** Instead of a list of directories, auto-imports are taken from `.nuxt` (`nuxt prepare` is mandatory), the project's child components are now rendered for real, and `mockNuxtRuntime` is enough instead of your own "stub + mock" pair; pass your own stateful stub in `stubs`. Keep testing-library `cleanup` and Pinia in your preload.
  - Stubs through `globalThis` (`Object.assign(globalThis, { reloadNuxtApp, useState })`) have no effect where the name is supplied by an import. Move the Nuxt runtime into `mockNuxtRuntime`, and a library name (`useWebSocket`, `useIntervalFn`) into `mock.module` of the library itself. `defineNuxtPlugin` and `defineNuxtRouteMiddleware` do not need stubbing. `/tables` and `/operations/client` also get `$fetch` from `mockNuxtRuntime`.
  - Child components are imported as in the build, even those replaced in `global.stubs`. If the chain contains `@nuxt/ui/components/prose` or another library module with `#imports`, replace it with `mock.module` before importing the page.
- `/test/e2e`: `standTest` — the browser does not go beyond the test stand and the test fails on page errors; `criticalPathBudget` — measurement of the critical path. **Replace your copies.** Tests with `console.error` calls that are triggered on purpose must name them in `expectedErrors`, and foreign addresses must be listed in `allow`. A refusal by your own server to a resource or a socket does not need to be named. Synchronous `<script src>` now counts toward the JS budget: the ceiling may have to be raised.

Details — [docs/tests.md](docs/tests.md).

### Server and Redis

- `/server/shutdown`: shutdown also waits for work left via `event.waitUntil`, within the same `requestsTimeoutMs`. Previously the pod exited immediately after the last response, and a send already started was lost.
- `/server/requests`: `waitForBackgroundWork` and request accounting — for a project with its own server entry.
- `/redis`: `createRedisClient` clients now have a `socketTimeout` of 5 seconds. Previously a node that died without closing the connection held commands until the TCP timeout. The timeout does not affect idle subscribers; for commands that wait longer (`BLPOP`, `XREAD BLOCK`), set your own `socketTimeout`.

## 1.4.1

- `stack.deployGuard`: after a rollout an open tab is reloaded only on navigation to another page. Previously a letter in the search box, a filter or a panel was enough if they write themselves into the address: typed text, focus and an open form were lost.

## 1.4.0

- `/access/client`: sign-in with a return to where the person was going. `signInRedirect(to, { required })` — for the global middleware, `useSignInReturn({ route, navigate, busy })` — for the sign-in page, `returnPath(value)` — a checked address from `?redirect=`. The sign-in page is `/auth/signin`. The update changes nothing by itself: replace your copies with these functions.
  - The sign-in page leads a signed-in user to `?redirect=`, not to the home page; if they signed in in a neighboring tab, the form notices it itself.
  - A foreign address in `?redirect=` (`//host`, `/\host`, the same with a space inside) and the sign-in page itself mean the home page: there is no loop.
  - You no longer need to check the OAuth connection step (`?sig=…`) yourself: users are not led away from it.
  - Name all pages open without sign-in in the `required` condition, including those not on the sign-in layout: otherwise a guest will be taken from them to sign-in.
  - A page with `required: false` does not wait for the session response. If it relied on it, let it wait itself — `waitForSession`.

## 1.3.1

- `/jobs`: a completed job no longer runs a second time because of a pooler restart. If there were no connections for longer than a second, the result was not
  written, and pg-boss declared the successful job failed. Writing the result is now retried for up to a minute.
- `/jobs`: a failed job produces one event even when the database was down at the moment of failure: previously «задача потеряна» was added to
  «попытки исчерпаны». The event is now sent by the queue `<bus name>.lost`, within 15 seconds. Fingerprints are unchanged, there will be no new issues. The
  `issues` field of a job with an invalid body became text in `reason`, and `pgboss.job.output` holds `event` and `error` instead of `reason`.
  **If you show the failure reason from `output`, read `error`, and keep `reason` for old jobs.** Also fix any test that expects
  `{ reason }` or the event immediately after the last attempt.
- `/jobs`: a failure reason with a null character or an emoji at the truncation boundary no longer prevents writing the result.
- Sentry: the response body of an external API does not go into the event even when it was passed in `new HTTPError({ cause, data })`.
- `/postgres`: `isTransientPgError` recognizes node death and DNS failure: `EHOSTUNREACH`, `ENETUNREACH`, `ETIMEDOUT`, `ENOTFOUND`, `EAI_AGAIN`.
- `/storage`: `publicUrl` encodes `#`, `?`, `%` and `\` in the key: the URL was cut off at them and led to a different file. URLs of other keys are unchanged.
  Tests that build a hostile URL (`%2F..%2F`) through `publicUrl` now check a harmless one: build it as a string.
- `/storage/assets`: `sweep` does not delete a chunk that was updated in the middle of a pass.
- The test stand rebuilds the project both after an edit to the package itself in `node_modules` and after an edit to `layers/`.
- The `oldChunks` guard does not require a specific address: a rule for port 443 is enough if it is for any private network, for the whole internet without
  excluded private networks, or has no destination.

## 1.3.0

- `stack.deployGuard`: a loading screen. **A project without its own `app/spa-loading-template.html` now shows it instead of a blank page** until
  the app is mounted: the background immediately, dots after 0.6 s, «Загрузка идёт дольше обычного. Подождите или обновите страницу.» after 8 s.
  Colors and font come from `stack.deployGuard.theme`, without it they are neutral. To leave the page blank, set `spaLoadingTemplate: false` in
  `nuxt.config.ts`. The package does not touch your own template, including one from a layer: to switch to the shared screen, delete the file. If you keep yours, add
  `<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>` to it: without it Safari keeps the page
  blank while web fonts or the app itself are loading. Without `position:absolute` the canvas would take up 300×150 and shift the screen.
- `app:load-timeout` (in Sentry: «Приложение не загрузилось за 45 с») no longer arrives while `waitForSession` is waiting for the session. Previously, during a database
  failure, every tab open at that time sent such a report. For a page that hung after the session response, the report arrives as
  before; its deadline is counted from the end of the wait.
- `/access/client`: `waitForSession` waits no longer than two minutes, even if the server accepted the request and is silent: then comes the 503 screen, while a page open
  to everyone simply opens. Previously the deadline was checked only upon a response, and without one the tab would wait forever.
- `/test/sentry`: `reachesSentry(error, errorReportFilter)` tells whether an endpoint error will reach Sentry with the project's filter. Previously a unit test had to
  use an internal file of the package.
- Checked against Nitro 3.0.261221-rc: the `bun` preset entry in it is the same, so Nitro can be upgraded even on 1.2.0.

## 1.2.0

- `/jobs`: a lost job no longer disappears silently. The handler did not finish within `expireInSeconds`, the pod was killed, the shutdown did not wait for it:
  each of these is now a «задача потеряна» event. Copies of failed jobs are collected by a new queue `<bus name>.lost`, read by the package itself. Jobs
  enqueued before the update do not get into it, and after a rollback to the previous version the unread copies live out their retention period; neither
  causes any harm.
- `/jobs`: each queue has its own issue in Sentry. Previously failures of all queues were grouped into one, and while it was open, nobody learned about a second broken
  queue. The former shared issue will receive no new events, it can be closed.
- `/jobs`: `createJobs({ consumes })` for a process that only sends jobs. Previously such a pod did not become Ready. It does not touch
  queue settings, it only creates the missing queues.
- `/jobs`: `heartbeatSeconds` on a queue, 180 s in `SCHEDULE_TICK` and `ASSETS_ROTATION`: the tick of a killed pod no longer holds the queue until the end
  of its budget. The timeout has a margin: a live tick survives a network outage of up to two minutes, and a second one does not start alongside it. A queue made from
  `SCHEDULE_TICK` with `expireInSeconds` of 180 or less is now rejected by `defineQueues`: add `heartbeatSeconds: undefined` to it.
- `/jobs`: bus queries now have a timeout, 60 s. Previously a network that died without FIN and RST stopped polling, schedules and writing of results
  for about sixteen minutes without a single error; now connections are reopened. Shutdown stays within its deadline even on such a network.
- `/jobs`: `send` wakes the worker of that queue in its own process, and the job does not wait for the next poll.
- `/jobs`: a job enqueued after SIGTERM is no longer lost. `jobs.stop` now closes only intake, while `send` works until
  `jobs.close` is called: handlers and requests that the shutdown waits for still enqueue jobs, and previously got «шина задач остановлена».
  Add a `close` step to `defineGracefulShutdown` as the first step:
  `{ name: 'соединения шины', close: jobs.close, timeoutMs: 5_000 }`. `budgetMs` will grow by these 5 seconds, and the shutdown guard may ask you
  to raise `terminationGracePeriodSeconds`. Without the step nothing is lost or hangs: process exit will close the connections.
- `/postgres`: `isTransientPgError` no longer mistakes the user's words for a disconnect, whether in the query text or in a server response that
  quotes them.
- `/better-auth`: a refusal of a disabled sign-in method, an invalid return from the provider and a navigation from another site are info, not error. Previously any
  scanner that walked through the Better Auth endpoints created an issue in Sentry for each one.
- `/test/access`: a `/**` entry in `guestAccess` opens only the catch-all `[...path].ts`, if the build has one; previously it also opened all its
  neighbors. An endpoint next to a catch-all that answers a guest with something other than 401 now needs its own entry. And the crawl always checks the catch-all itself: previously
  `[id].ts` from the same folder answered at its address, and an unprotected catch-all passed as protected.
- `/access`: `unavailableKind(status, body)` tells whose 503 it is, the app's or the gateway's; for XMLHttpRequest and your own retries. The type
  `UnavailableKind` is here too, not in `/access/client`.
- `/storage/assets`: `mark` in a directory without chunks fails, as `publish` does. Previously it answered «обновлено 0», and a month later `sweep` would have deleted
  the chunks of a live build.
- `/postgres` exports `createTransientGate`, `/logger` exports `createLogThrottle`.
- The `serverModules` guard enforces layers: the platform (`shared/` and `server/` outside modules) imports neither modules nor what stands above them, and
  modules do not import those who assemble them. Previously nobody saw a cycle through `server/utils`. After the update, name the files that use modules and are not a
  route, plugin, middleware or Nitro task: `above: { 'server/utils/auth.ts': 'причина' }`. If the guard is still red after that, the import
  really does lead upward: move the shared code down to `server/utils` or `shared`, and until then name the file in `except`.
- The `oldChunks` guard: a pod with its own `networkPolicy` must have a path to Spaces inside the DigitalOcean network, via a private address. Without it a chunk
  of the previous build returned 502 after five seconds, and this was visible only on production.
- `stack.deployGuard.theme.font`: the app font on the «Страница не загрузилась» and «Браузер устарел» screens.
- Guards no longer fail on an `import` from `package.json`.
- The `serverModules` guard: entries from `entries` must now be as narrow as `index.ts`: only `export { … } from './…'` is allowed. And they must not
  pull in `@better-auth/*`, `@nuxt/*`, `nitropack` or virtual modules `#…`, in addition to what was already forbidden.
- Sentry and the log: the Telegram bot token, the Mini App launch string (`tgWebAppData`), the `initData` and Telegram Login signatures and the query of outgoing requests
  no longer get into events or into lines of the server `createLogger`. The browser does not send the page URL fragment at all.

## 1.1.0

- Permissions and session: `/access`, `/access/server`, `/access/client`, `/test/access` and the `stack.access` setting. They replace `nuxt-authorization`.
- `/better-auth`: `rethrowSessionReadFailure` — a database failure in `customSession` returns 503, not an empty 500.
- Sentry: in the browser, a deliberate 4xx from `createError` and API refusals about the session are no longer sent on their own, only through the logger; on the server, the same applies to 503
  `SESSION_UNAVAILABLE`. The tunnel learns the user from the session itself.
- `ignoreNetworkErrors` also silences a network failure through `$fetch` («<no response> Failed to fetch»). An expired deadline and a cancellation remain events.
- `stack.deployGuard.oldChunksFrom` — for projects without a CDN: files of past builds that are not in the image are served by the server from a public bucket
  to which the rollout publishes chunks. A tab opened before the rollout keeps working without a reload.
- The `oldChunks` guard: a project must have either a CDN or `oldChunksFrom` with publishing to the same bucket. A project with neither will turn red after the update:
  set `oldChunksFrom` or `oldChunks: { skip: 'причина' }`.
- `laneContract: { telegram: { NUXT_TELEGRAM_TOKEN: 'причина' } }` — the bot token is left to the lane on purpose.

## 1.0.0

First release. Replaces `@mttzzz/nuxt-sentry`, `@mttzzz/nuxt-stale-deploy-guard`, `@mttzzz/nuxt-mailer` and `@mttzzz/nuxt-claude-infra`.
