# Interface — Nuxt UI components

Build every screen from Nuxt UI components. A custom one is allowed only when Nuxt UI has nothing of the kind, and after the project owner agrees. Before writing your own,
open the documentation for the version the project uses. Change the look through the theme (`app/app.config.ts`) and `:ui`, not with your own CSS on top of a component's parts.

A custom element also means keyboard, focus, screen reader, dark theme and phone support, which you will have to build and maintain yourself.

## What to replace with what

| Custom                                                    | Nuxt UI                                                                                                          |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `<button>`, a link styled as a button                     | `UButton`; a whole row or tile — `UButton variant="ghost"` or `"link"` with a slot                               |
| a switch made of buttons, `role="radiogroup"`             | `UToggleGroup`; page sections — `UTabs :content="false"`                                                         |
| choice cards, `<input type="radio">`                      | `URadioGroup variant="card"` or `"table"`                                                                        |
| `<input type="checkbox">`, a list with checkboxes         | `UCheckbox`, `UCheckboxGroup`; with search — `USelectMenu multiple`                                              |
| `<table>`                                                 | `UTable`; a list from the server — [`DataTable`](tables.md#the-list-table)                                       |
| a bar with a percentage width, `role="progressbar"`       | `UProgress`; several parts — `UProgressGroup`                                                                    |
| a field with «+» and «−», `<input type="number">`         | `UInputNumber`                                                                                                   |
| `<input type="date">`, a custom calendar                  | `UInputDate`, `UCalendar`                                                                                        |
| `<input type="range">`, `role="slider"`                   | `USlider`                                                                                                        |
| a field of a search, with its magnifier and cross         | [`/search-field`](#the-search-field)                                                                             |
| tags in a field                                           | `UInputTags`                                                                                                     |
| a hidden `<input type="file">` and a file drop area       | `UFileUpload`: for your own button — the slot with `open()`, for the drop area, use the component's built-in one |
| `<details>`, «Показать ещё»                               | `UCollapsible`, `UAccordion`                                                                                     |
| `<dialog>`, a custom layer, `role="dialog"`               | `UModal`, `USlideover`, `UPopover`                                                                               |
| `animate-pulse` on a `div`                                | `USkeleton`                                                                                                      |
| a chart made of `div`s, your own SVG or `UChart`          | Unovis (`@unovis/vue`) — an exception to the rule, see below                                                     |
| a browser tooltip, `title`                                | an `aria-label` for [a bare icon](#a-bare-icon-says-what-it-does), `UTooltip` elsewhere; guard `browserTooltips` |
| `confirm()`, `alert()`                                    | `UModal` via `useOverlay`                                                                                        |
| a card made of a `div` with your own class                | `UCard`, the look goes in the theme; clickable as a whole — `UPageCard`                                          |
| a metric tile                                             | `UPageCard`                                                                                                      |
| notice box, empty list, person with an avatar, error page | `UAlert`, `UEmpty`, `UUser`, `UError`                                                                            |
| a header and page menu made of `div`s and links           | `UDashboardGroup`, `UDashboardSidebar`, `UDashboardNavbar`, `UNavigationMenu`; a sidebar's — `/sidebar/menu`     |
| a theme switch, `UColorModeButton` and the like           | [`/sidebar/top`, `/sidebar/theme-button`](#the-top-of-the-sidebar-and-the-theme); guard `themeSwitch`            |
| a sign-in page                                            | [`/sign-in/form`](sign-in.md)                                                                                    |

## The top of the sidebar and the theme

The theme is chosen in one place, the top of a sidebar is the same in every project (the logo, the theme, the collapse button), and its menu works
collapsed too.

```vue
<!-- app/layouts/default.vue -->
<script setup lang="ts">
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
      id="default"
      collapsible
      resizable
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed">
          <AppLogo v-if="!collapsed" />
        </SidebarTop>
      </template>
      <template #default="{ collapsed }">
        <SidebarMenu
          :items="menu"
          :collapsed="collapsed"
        />
      </template>
    </UDashboardSidebar>
  </UDashboardGroup>
</template>
```

- **A large tablet held upright begins with the menu collapsed:** beside the full one the page has less room than on a small tablet, where the menu is a drawer. Whoever opens it finds
  it open the next time; on its side the tablet has the words.
- **The logo** goes into the slot, and only while the sidebar is open: `v-if="!collapsed"`, as above. The slot is drawn collapsed too, for a button people need there (a search);
  it goes under the theme and is cut to 4rem. Open, the logo has about 90 pixels at Nuxt UI's default width on a 1280 pixel window: draw it small, or give the sidebar a larger `default-size`.
- **Collapsed**, the button that opens the sidebar keeps its height and the theme goes under it. No `ui.header` of your own is needed: remove the one that
  made a column.
- **The menu** is `/sidebar/menu`: a vertical `UNavigationMenu` with its props, listeners and slots. Collapsed, an icon has a tooltip with its words, a
  screen reader hears them, and a group with `children` opens by a press: do not pass `popover` of your own, bare it opens on hover, which a finger and
  the keyboard do not have.
  - **Every level of a group is in its list**, in the order of your items: a group inside it is a section under its name, a deeper one under its path
    (`Консалтинг › Шаблоны`), and one with a page of its own begins with the link to it. A page chosen closes the list. Your `#item-content` is used
    instead.
  - **The group of the open page is marked** without `active`: a page at the address of an entry or under it, for an `exact` entry at its address only.
  - **A `badge` with a number becomes a dot** on the icon, and a group has one for a number inside it; a screen reader still hears it. A zero and a word
    («бета») have none, `chip: false` takes a dot off. A count that is not a `badge` needs `chip: true`, and only while collapsed: Nuxt UI draws it in the
    open menu too.
  - **What was opened by hand stays open** through a collapse and an expand, and a menu that was collapsed when the page opened shows your `defaultOpen`
    groups: remove a `:key` of your own. Nothing is kept over a reload.
- **Everything of a collapsed sidebar stands on one line, its middle:** the two buttons of the header, `UDashboardSearchButton`, the menu and the footer, whatever
  padding you gave the open one: collapsed it is 1rem at any width of the window. What you draw in the body yourself needs a middle of its own (`mx-auto`), a wide button of the footer `justify-center`.
- **Its height** is `--ui-header-height`, 4rem. If your pages have a lower bar, set it on the sidebar: `class="[--ui-header-height:3rem]"`.
- **The drawer of a phone lies over every overlay created before it:** Nuxt UI creates it at its first opening. A search or a window opened once from the header and
  then again from inside the drawer opens behind it, and nothing is seen. Close the drawer when you open such an overlay. `openVoice()` of `/voice` needs no care.
- **On a phone** the logo and the theme stand in the menu, beside its own toggle. A link to the page already open closes the menu as any other.
- The sidebar has to be `collapsible`: in one that is not, the collapse button does nothing.
- **Without a sidebar**, put `<ThemeButton />` of `@mttzzz/nuxt-stack/sidebar/theme-button` into your header.
- Until the first click your `colorMode` default stands, `system` included.
- **Give the sidebar an `id`:** it is the key in the storage. Without one the key is its place in the tree, and an edit of the layout forgets a collapsed menu.
  A width somebody pulled out is kept beside it until you give another `default-size`: the new one reaches everybody.
- **Collapsed stays collapsed** after the browser is closed: the package keeps what a `UDashboardGroup` remembers in `localStorage`, not in a session
  cookie. A dashboard rendered on the server wants `storage="cookie"`.

## The person at the bottom of the sidebar

The same in every portal: the picture on the line of the icons, the name and the e-mail beside it. It leads to the person's own page, where «Выйти» is
(`/profile/board` has it), so there is no menu. On an «enter as» visit the same place says «Вы смотрите как …» and leads back.

```vue
<script setup lang="ts">
import SidebarPerson from '@mttzzz/nuxt-stack/sidebar/person'
import { authCall } from '@mttzzz/nuxt-stack/sign-in'

async function returnToSelf() {
  const answer = await authCall(() => authClient.admin.stopImpersonating())
  if (!answer.failure) reloadNuxtApp({ path: '/users', force: true })
  return answer
}
</script>

<template>
  <UDashboardSidebar
    id="default"
    collapsible
    :ui="{ footer: 'flex-col items-stretch gap-0.5' }"
  >
    <template #footer="{ collapsed }">
      <!-- The lines of `/voice/menu` stand above it. -->
      <SidebarPerson
        :collapsed="collapsed"
        to="/profile"
        :back="returnToSelf"
      />
    </template>
  </UDashboardSidebar>
</template>
```

- **Who it is** comes from the session of `provideAccess`: `name`, `email` and `image`. Without a name the e-mail stands in its place. Where people know a person by another name, or the picture is not in the
  session, give `name` and `image`. Without a session nothing is drawn.
- **`back`** is asked for only on a visit (`impersonatedBy` of the session), so always give it. It asks the server and leads away. The `failure` it returns, or what it throws, is
  said in a notice; a press lost with the connection is repeated before that. Where the session has ended by itself there is no notice: the session is read again, and
  `ended` of your `watchSession` leads to the sign-in page. Remove a button of your own that ends the visit, and a strip that says whose eyes these are.
- **Without a page of the person's own** leave `to` out and give `exit`, of the same kind as `back`: «Выйти» stands beside the name. With `to` it is not shown.
  Where the right to that page can be taken away, give both: `:to="can('viewProfile') ? '/profile' : undefined"` and `:exit`, or such a person cannot sign out.
- **`bar`** is for a header: the picture alone, 40 px, the name and the e-mail in a tooltip. A portal with a top bar on phones puts the line into both places.
- **`#end`** is a place at the right end of the line, beside the link: a balance, a press of its own. The words give way to it. Under the mouse and on its own
  page the line is one plate with it; what you put there lights by itself, so take a `ghost` button and no margin. It is not drawn while collapsed or in a header; on a visit it is.
- A test finds the link by the name and the e-mail together: `getByRole('link', { name: 'Anna Kim' })` without `exact`.
- **The footer has the padding of the body above it**, or the picture stands beside the line of the icons: of itself both have the same. Where you gave the body `p-2`, give the footer `p-2` too.
- The page `to` leads to is marked as an entry of the menu is, for a screen reader too.

## A bare icon says what it does

The package has one tooltip for the whole portal, and it goes to whatever the mouse is over. Nothing is written for it:

```vue
<UButton icon="i-lucide-trash-2" aria-label="Удалить заказ" />
```

- **Who speaks:** a button or a link whose words cannot be seen: none at all, only a symbol or a number beside the icon, or words kept for a screen reader (`sr-only`, or hidden on a
  narrow window). It says its `aria-label`, otherwise those unseen words. A disabled one speaks too, and so does a small image with `role="img"` and an `aria-label`.
- **Who is silent:** what has words to be seen; what has a `UTooltip`, a card under the mouse or a `title` of its own; a button whose menu or window is open; a switch and a checkbox
  (their words stand beside them); the arrow inside a field with a list; an image beside the same words; anything larger than 240×96 px: a picture, a chart, a link over a whole card.
- **`data-hint="…"`** on anything says those words instead: a block of a calendar, a mark in a list of hundreds, where a `UTooltip` around each would cost more than the
  rows. The same words as those of the element are shown only while they are cut. On a large block the tooltip stands at the mouse.
- **`data-hint-cut="…"`** speaks only while the words of the element, or of anything in it, do not fit their box: `truncate` and `line-clamp-*` alike, measured when the mouse
  comes. Its words may say more than the page does: a name with its number. It stands on the box that cuts or around it, not inside. Beside a `data-hint` it is not read.
- **`data-hint=""`** keeps an element silent with all that is in it.
- **The keyboard:** a step onto such an icon (Tab, the arrows) says its name too. A focus given back by a closed menu does not.
- **Its look and its delay** are those of every `UTooltip` of yours: the `tooltip` of your theme and `<UApp :tooltip>`. Only one tooltip stands at a time. It needs `UApp`.
- **A `UTooltip` of your own around a bare icon** is needed only for words other than its name or for a key (`kbds`): remove the rest, each is a component per icon.
- **A finger asks by a tap, where a tap does nothing else:** a mark, a capsule of state, cut words, a locked button (`disabled` or `aria-disabled="true"`) show their `data-hint` or
  `data-hint-cut` until a tap elsewhere, a scroll or another page. So say there WHY a button is locked. A button, a link or a field that works does what it does and shows
  nothing, and the `aria-label` of a bare icon is not shown to a finger at all.
- **In a row that opens the row wins:** a tap on a mark in it opens the row and shows no hint, or a part of every row would not open; the page behind it has room to say it all.
  Such a row is known by `cursor-pointer` or, in a `UTable`, by `on-select`: give one of your own the class. A locked button in it answers, and the row stays closed.
- **A screen reader** reads out a `data-hint` asked for by a tap or reached by the keyboard. Nobody knows of it before that: what cannot be missed belongs into the name too.
- **The code** comes with the first move of the mouse, the first step of the keyboard or the first tap on a `data-hint`; a phone that finds none never loads it.
- **Escape** closes the list or the window under a tooltip at once, a `UTooltip` of yours too. Reka alone closes the tooltip first, and the list only at the next press.
- **A `UTooltip` that lies over the next button** and goes when the mouse comes to rest there no longer leaves that button silent: Reka alone waits for one more move.
- **A browser test** that looks for the words of an icon by text while the mouse rests on it finds them twice: look for the button by its role and name.
- **A tooltip layer of your own** that serves `data-hint` or bare icons has to go: the two would take the place from each other.
- `stack: { hints: false }` turns all of this off, the cure of Escape included.

## The search field

`UInput` with a magnifier and a cross, for a list, a page or a window. Its hint is never cut by the cross or by the neighbours.

```vue
<script setup lang="ts">
import SearchField from '@mttzzz/nuxt-stack/search-field'
</script>

<template>
  <SearchField
    v-model="search"
    placeholder="Имя или телефон"
    :loading="isReading"
    class="w-80"
  />
</template>
```

- **`placeholder` is the hint and the name for a screen reader:** say what can be searched for. Without one it is «Поиск». Another name goes into `aria-label`.
- **The cross** is there only with text and takes no room before that. It clears the field and sends at once; a finger gets 40 px around it.
- **Escape** clears too, and only the next press closes the window around the field.
- **`/`** brings the focus here, by the place of the key, so in a Russian layout too. Not while something is typed elsewhere, and not from under an open window.
  `:slash="false"` switches it off: for a second field of a page, or where the portal has given the key to something else.
- **`v-model.lazy`** sends on Enter or on leaving the field. Until then the text stays in the field whatever is drawn anew around it, so a list's search needs no copy
  of your own. Without `lazy` every letter is sent: put the delay on the request (`refDebounced`), not on the field.
- **`autofocus`** works where there are keys; on a finger's screen it would raise the keyboard over the list. `loading` turns the magnifier into a spinner,
  only while something is searched for.
- The rest is `UInput`: `size`, `variant`, `:ui`, `maxlength`, `@keydown`, and `inputRef` of a template ref. It is `type="search"`: a test finds it by
  `getByRole('searchbox', { name: 'Имя или телефон' })`.

**A `UInput` or `UInputMenu` of your own** keeps the room of `#trailing`, 36 of its pixels and more, whether the slot shows anything or not. Where the slot is empty until something is
typed, or hidden (`trailing: 'hidden'`), give the room back while the hint is seen: `:ui="{ base: 'placeholder-shown:pe-2.5' }"`. Not where the slot always shows something (a unit, an
eye, an arrow), or the hint goes under it.

### A full row

A toolbar with more than it has room for takes it from somebody. Decide from whom, or the browser takes it from everybody at once, and words are cut that had room a moment ago.

1. **The search gives way first,** down to its hint and no further: `SearchField` does so by itself, whatever `w-*` you gave it. That width is where it starts. A width of your own
   smaller than the hint stays as you wrote it, and a `min-w-0` takes the limit off.
2. **Then a label with two parts loses the second:** «5 января · сегодня» becomes «5 января». A container query does it without a script: `@container` and a least width
   on the button, `@max-[13rem]:hidden` on the second part.
3. **Buttons and switches do not shrink** (`shrink-0`): a word cut in a button is worse than a button in the next row.
4. **What still does not fit goes to the next row** (`flex-wrap`) or into a menu. In a row that wraps nothing shrinks before it has wrapped: give the search `flex-1`
   there, or, where a second row is not wanted, a `w-*` a little above its hint (`max-xl:w-44`).

- A group inside the row has to be allowed to shrink too, or the search in it keeps its full width: `:ui="{ left: 'min-w-0' }"` of a `UDashboardToolbar`.
- **On a phone a hint has about 300 px, 35 letters, in a row of its own.** A longer one ends with dots. Say less there: the hint tells what to type, and a list of everything
  that can be found belongs into the empty list under the field. `UDashboardSearch` takes it from `placeholder`.
- `nuxt-stack inspect` names every hint that is cut: [«подсказка обрезана»](inspect.md#what-it-sees).

## Pitfalls

- `UTable`: `table-fixed` does not hold widths under a grouped header, set them on the leaf columns. The cells of pinned columns
  have the ground of the page (Nuxt UI's own is translucent, and the words under them are read through it): a table on another ground gives them its own, `ui: { td: … }` or
  `meta.class` of the column. `virtualize` is read once, on creation.
- The package has already neutralized the mouse wheel over a number field: `disableWheelChange` and your own handlers are not needed.
- `UInput` does not notice a `#trailing` slot that appears later (`<template v-if="query" #trailing>`): it leaves no room for it, and the typed words
  run under the cross. For a search take [`SearchField`](#the-search-field). In another field keep the slot there always, with a `v-if` on what is inside it and
  `leading-icon` in place of `icon`, which an empty slot would show a second time; `placeholder-shown:pe-2.5` gives its room back to the hint.
- The package makes `UTooltip` a narrow column. The text must be a phrase, not a paragraph: a long explanation belongs in `UPopover`, which also opens on tap.
  On a phone the tooltip does not appear at all, so show important things on the page.
- `UToggleGroup`: a second click on the selected item clears the selection, and `required` does not change that. Where something is always selected, use
  `:model-value` and `@update:model-value`, whose handler ignores an empty value, instead of `v-model`.
- `UFileUpload`: a dragged file of the wrong type is discarded silently, report it in `@reject`. `accept` does not check what was chosen in the dialog, so keep your own
  type check. Without `reset` the same file cannot be chosen a second time.
- `UDashboardGroup` takes the whole screen and does not scroll by itself: a page on a plain `div` inside it gets cut off at the bottom. Put the content in
  `UDashboardPanel`, and a card or table placed directly in its `body` needs `shrink-0`, or it gets squashed.
- A button in the flow below a field loses the click: the press takes focus away from the field, the error text disappears, and the button moves out from under the finger. Reserve the space
  with the `help` property of `UFormField`: the error takes its place.
- `UTable`: below a row expanded via `getSubRows` there is one more, empty row — `td: 'empty:p-0'` removes it. The table replaces an empty cell slot
  with the raw value: wrap content with `v-if` in a `span`. A third click on a header removes sorting unless you set
  `enableSortingRemoval: false`.
- Do column highlighting in a large table with an attribute on the cells, not with Vue state: state re-renders the table on every mouse move.
- `UInputDate` emits every digit of the year: an extra one turns 2026 into 0007, and `min-value` only colors the field while the year goes into the form. While the year
  is incomplete, keep the value to yourself and emit the last complete date; show that one on `@blur`. Conversion through `new Date(7, …)`
  adds 1900 to a two-digit year. A period that is expanded into days produces hundreds of thousands of dates during typing.
- `UPageCard` with `to`: the link lies on top of the content, so tooltips, checkboxes and buttons inside need `relative z-1`.
- The `UError` button navigates inside the application. If the tab has to be reloaded after a failure — `:clear="false"` and your own `UButton external` in `#links`.
- `UChip`, `UBadge` and `UAvatar` accept only theme colors in `color`. A color from data (chart series, label) goes as a CSS variable through `:ui`.
- `h(UButton, …)` in a composable fails the type check («union type that is too complex»): `const SortButton: Component = UButton` helps.
- A cleared date field returns `null`, and `z.coerce.date()` turns it into 01.01.1970. You need a schema that lets `null` through or rejects it.
- `UFileUpload` with your own markup in the slot does not accept drag and drop: a dropped file silently disappears, only the component's own drop area
  has a drop zone. The slot with `open()` is for a choose button. Your own zone needs `useFileUpload` from `@nuxt/ui/composables`.
- `UCarousel` in a modal: right after opening, the arrow keys do not page, focus is on «Закрыть» — put it on the carousel. A `<video>` inside needs
  `@keydown.stop`, or an arrow key both seeks and pages.
- `UChatAttachment` writes the file size in English («82KB»): pass the Russian one in `description`.
- A button visible only on hover (`opacity-0 group-hover:opacity-100`) is transparent but still catches presses: a finger aiming at the row
  deletes the record. It also needs `group-focus-within:opacity-100` and `any-pointer-coarse:opacity-100`: `pointer-coarse` and `hover: hover` do not detect
  a laptop with a touchscreen, its primary pointer is the mouse. Phone emulation will not show this; launch Chromium with
  `--blink-settings=primaryPointerType=4,availablePointerTypes=6,primaryHoverType=2,availableHoverTypes=2`.
- `UInputNumber` with `min` and `max` silently replaces an out-of-range number. For the person to see an error under the field — `allow-invalid`, with the limits in the schema.
- `UForm` with a schema: `novalidate`, or a browser tooltip in the browser's language appears over your error (`type="email"`, `required`).
- A `UTable` header has two rows, the second being an empty separator: a test that counts `getByRole('row')` will be off by it.
- `UColorModeButton` draws the icon of the current theme, not of the one it will switch to: change it in `ui.icons.light` and `ui.icons.dark`.
- `UPageColumns` puts `will-change-transform` on the cards, and a chart tooltip goes under the neighboring card: `*:will-change-auto` fixes it.
- Two fields in one `UFormField` get the same `id`: give the second its own `UFormField`.
- `UTable` adds about 16 KB to the first screen. If the budget turns red, move what is not visible on the first screen into a separate chunk (`Lazy…`).
- `UForm` locks the fields during validation and submission: focus is lost, and on a phone the keyboard hides. `:loading-auto="false"` fixes it.
- `defineShortcuts` with a letter is dead in the Russian layout: it compares «л» with `k`. Pass `{ layoutIndependent: true }`. `UDashboardSearch` and
  `UContentSearch` do not, so give them `shortcut=""` and define Ctrl+K yourself:
  `defineShortcuts({ meta_k: { usingInput: true, handler: () => (isOpen.value = !isOpen.value) } }, { layoutIndependent: true })`.
- `USkeleton` has `role="alert"`: a test that looks for an alert finds the placeholder first, so look for the words.
- `UFormField` links the error to the field but does not announce it to the screen reader: put the text in the `#error` slot with `role="alert"`.
- `UInputNumber` in a `UFormField` with `name` renders a hidden copy of the field, and a form with a single field is not submitted on Enter: give `UInputNumber` itself
  `name=""`.
- `UInputNumber` with `maximumFractionDigits: 0` rejects the separator but not the digits after it: `2,5` comes out as 25. Allow fractions and reject them
  with the schema, and so that the field does not round by itself, add `allow-invalid`.
- `UTooltip` on a full-width block appears under its middle, far from the text: shrink the block (`self-start`).
- `UEmpty loading` sets `aria-busy`, and the screen reader may stay silent: `:aria-busy="false"`.
- `UTabs` switch on `mousedown`: `element.click()` in a test does not change the tab.
- The Unovis axis reserves space for tick marks even with `tickLine: false`: in a narrow margin the label gets cut off, `:tick-size="0"` is needed.
- `Lazy…` above other content shifts it when it finishes loading: give the block a fixed height.
- An object in a prop inside `v-for` (`:ui="{ … }"`, `:avatar="{ … }"`) is new on every render, and Vue updates all the rows. In a list of hundreds
  of rows, move it into a constant: a checkbox click becomes about ten times faster.
- `UCheckboxGroup` compares every row with all the checked ones. Where there are hundreds of rows, use a `UCheckbox` per row.
- **On leaving the field, `UInputNumber` silently rounds to `step`, and without `step` to an integer:** `12,50` becomes 13. For money — `:step="0.01"`, or
  `:step-snapping="false"` if «+» and «−» need a bigger step. The grid starts from `min`: with `min` 1 and step 10, 50 turns into 51.
- Round a sum of fractional numbers before comparing: 0.1 + 0.2 is greater than 0.3, and the form will show an excess that does not exist.
- `UInputNumber` emits the number only on leaving the field. A total that is calculated during typing has to follow `@input`.
- `UAlert` placed directly in a scrolling `flex` column gets squashed and loses its second line, as `UCard` does: `shrink-0` is needed.
- In a `UPageCard` with `to`, the link itself has zero size: a test must click the card, not the `<a>`.
- A calendar and `UInputNumber` inside a modal make the page heavier even while the modal is closed: make its content a separate component loaded via `Lazy…`.
- `UStepper`: name the open step in the page heading. reka-ui writes its own «Step 2 of 5» line for the screen reader in English, the package hides it.
- `UEditor` with `content-type="markdown"` loses tables and expands `<details>`: do not use it to show someone else's markdown.
- `UTable` with a dozen narrow columns: give them `w-px`, not a width with a minimum, or they come out twice as wide.
- `URadioGroup` in Playwright: an arrow key selects an item only if the key is held down — `press('ArrowRight', { delay: 80 })`.
- A button reduced to an icon on a phone: `:ui="{ label: 'max-sm:sr-only' }"`, not `hidden` — with `hidden` the button loses its name, and neither
  a screen reader nor a test will find it.
- `UInputTags` with a pattern `delimiter` glues tags together when the text arrives in one piece (drag and drop, keyboard suggestion): only
  the first delimiter is cut out. Split the piece yourself when adding.
- `UColorPicker` works only with a mouse or finger: a field with the color code is needed next to it.
- `UTable` watches rows deeply: give a long list `:watch-options` without `deep`, and give a cell handler the row number, not the row itself. With
  1000 rows, scrolling takes half the time.
- `UTable virtualize` does not let you set `aria-rowcount` on the table itself: the screen reader hears only the rendered rows. State the full count in
  text nearby.
- `UCard` puts the content in its own box, and a sticky header inside stops sticking. Make a flat body with a theme variant, not with your own `div`.
- `UError` takes its text from the error, and for a 404 it is English: pass your own words.
- `USelectMenu` with a hundred items or more must have `virtualize`: without it every checkbox re-renders the whole list. It assigns the row height rather than
  measuring it, so keep the title there to one line and show it in full in a tooltip.
- `UTree` with `virtualize` gives the search by letters an empty text for every row: Space scrolls the list to the top, a letter throws. Name the text:
  `:virtualize="{ estimateSize, textContent: (item) => item.label }"` (seen in Nuxt UI 4.13).
- A replacement changes the markup: move tests that look for `button` or `table` by tag to role and name.
- `UTable` is heavy: about 30 KB gzip on a page that did not have it yet.
- Page weight: check the critical path budget if the component gets into the first screen.

## Charts — Unovis

Draw all charts with Unovis (`@unovis/ts`, `@unovis/vue`), not with `UChart` or custom markup. Everything around a chart (card, toggles, period,
empty state) must come from Nuxt UI.

- Make each chart a separate component and load it through `Lazy…`. With a regular import on a page, neighboring screens get its weight too: `NuxtLink` prefetches them.
- Import piece by piece: `@unovis/vue/components/stacked-bar`, `@unovis/vue/containers/xy-container`. Importing from the package root pulls extras into the build, for example
  the maps worker file: the page does not download it, but it still goes into the image and the bucket.
- A bar cannot be selected from the keyboard: the same choice needs a regular toggle next to the chart.

## Phone and tablet

The factory theme does this for every project on Nuxt UI; a project's `app.config.ts` and `:ui` win.

- **`UDashboardNavbar` stays one row below `sm`.** A button in `#right` with a leading icon shows only the icon; its words stay for a screen reader.
  Deleting, saving and sending keep their words: a button of the `error` colour and a `type="submit"` do so by themselves, any other needs
  `data-worded` on it. So does a button whose words are the chosen value (a period, a warehouse). Such a button gives up its icon there
  if its words are its `label`; with words in the slot the icon stays.
- **The title** is `text-sm` there. A plain title, or a text `<span>` of a page wrapper, takes up to three lines; a title built from the project's
  own markup (`<div><span>…</span><UBadge /></div>`, a name inside a button, an `<h1>` beside an arrow) stays as the project made it, so keep your own
  `max-sm:whitespace-normal max-sm:line-clamp-3` on the text, or it is cut in the middle of a letter. `hyphens-auto`
  helps long words there (it needs `lang` on the page). `ui.dashboardNavbar.slots.title: 'max-sm:line-clamp-2'` sets another number of lines.
  On a wider screen without a mouse (a tablet, a phone on its side) such a title takes up to two lines, for a finger has no tooltip to read the rest in.
- **Horizontal `UTabs` and `UStepper` that do not fit scroll sideways** at any width of the window, a laptop beside an open side menu included: labels
  whole, and the active one in view when the page opens, Safari included.
  The edge that hides tabs fades.
- **Soft and subtle warning alerts** keep a yellow icon on a light page; their words are the dark amber of the status colours.

In a Nuxt UI project the package itself keeps the shell (`UDashboardGroup`), modals, side panels and toasts within the visible part of the screen: the on-screen
keyboard does not cover the field, the header does not slide past the edge, nothing lies under the notch or the bar at the bottom. It appends
`viewport-fit=cover` to `viewport`; the rest of the line is yours. What follows the keyboard comes to a touch screen only, beside the page: a browser test of
your own that fakes `visualViewport` needs `hasTouch: true` and a quiet network before it types.

- **Your own elements at the screen edge** (`fixed`, a window with its own height) must use the same variables: `--view-top` and `--view-h` instead of `0` and `100dvh`, `--safe-left`,
  `--safe-right`, `--safe-bottom` instead of `env(safe-area-inset-*)`. `h-screen`, `100dvh`, `min-h-svh` in the shell and in modals will end up under the keyboard.
- **Home Screen icon** opens the page it was added from, as long as the manifest has no address. Put `public/site.webmanifest` with
  `id`, `start_url` and `scope` equal to `/`, `name`, `short_name`, `display: standalone` and icons, and a link to it in `app.head.link`.
  The phone reads the manifest and meta tags when the icon is added: after an edit, the icon has to be added again.
- **Manifest in `app.head`** applies to all pages. The icon of a page meant for people without an account would open the login instead of that page: remove
  the manifest link from such a page.
- The icon images are in `public`: if this folder has appeared for the first time, add it to `Dockerfile` and `.dockerignore`; the test stand will not show that it is missing.
- **`autofocus` on a page, or in a window that opens on a list, raises the keyboard over what the person came for.** Give the focus only where there are keys:
  `!matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: fine)').matches`; the package's own sign-in, filters and archive do. A window opened for its one field keeps it.
- **After a turn an app on an iPhone reports too little under the keyboard** until it is started anew. The package puts its own number over `visualViewport.height` for as long as the
  phone's is wrong: popovers, lists and your own code that reads it stand above the keys.
- **Height «down to the bottom of the window» set by script** (`innerHeight - rect.top`) knows nothing about the bar at the bottom or the keyboard. Measure to the bottom of the panel:
  `closest('[id^="dashboard-panel-"]')`.
- **Hidden past the edge with `translateX(100%)`**, an element with a `--safe-right` offset is visible in the notch strip: shift it by `calc(100% + var(--safe-right))`.
- **A key in a field with hidden characters:** iPhone takes it for a new password, covers half the screen with a «Use Strong Password?» suggestion and, on a button press,
  fills in a random one. `autocomplete` (`off`, `current-password`) and `-webkit-text-security` instead of `type="password"` do not help: the only thing that helps is
  a visible field with `autocomplete="off"`.
- **The package sets the width of select lists.** Remove your own `min-w-fit` in the `select` and `selectMenu` theme, it pushes the list past the screen edge: `min-width`
  is stronger than `max-width`.
- `@container` on the shell resets the scroll of the tables inside in WebKit.
- **A modal from the mobile menu** (search) is drawn by iOS under the menu itself: close the menu first.
- **A list pinned to the bottom** (a conversation) must also watch the height of its scroll window: the keyboard changes it. On rotation iOS sends `scroll`
  before `ResizeObserver` fires: while the sizes differ from the ones the observer saw, do not count it as leaving the bottom.
- **A phone in landscape is wider than 768 px**, so `max-width: 767px` gives it the desktop layout, while about 160 px remain with the keyboard up. Choose a full-screen window
  by `(max-width: 767px), (pointer: coarse) and (max-height: 500px)`.
- **`short:` is a phone held sideways**, a Tailwind variant of the package: `(max-height: 30rem) and (orientation: landscape)`. A tablet on its
  side is higher, and the keyboard of an upright phone does not turn it on. Remove a `@custom-variant short` of your own. There by themselves:
  - `--ui-header-height` is 2.75rem at most: the header of a page, of the menu and of a window. Set it on an element inside `body` for another.
  - The head, the foot and the body of a window have less padding (`--window-bar-y`, `--window-body-y`). A `p-*` or `py-*` of your own wins as before.
  - While something is typed on the page, `UDashboardNavbar` is not drawn and comes back with the keyboard gone. It stays while the field is in the
    navbar itself, in a window or in a popover. `:ui="{ root: 'short:in-data-[nuxt-stack-typing=page]:flex' }"` keeps it. In a window the
    description goes the same way, so what must be read while typing belongs into the body.
  - The menu in the drawer scrolls whole, its footer at the end; only its header stays.
- **A window is never under the notch**, whatever `max-w-*` you gave it: the package sets its width. A `w-*` of your own must leave
  `max(1rem, var(--safe-left), var(--safe-right))` on both sides.
- **A phone held sideways leaves the body of a panel a few lines** under a navbar and two toolbars. The package does not move them: as a default
  it would put what stands at the foot of a body below the screen (the field of a chat, the line under `DataTable`), and the `#footer` of a
  panel too. A panel whose body is one list with nothing under it may let its header scroll away:

  ```vue
  <UDashboardPanel :ui="{ root: 'short:overflow-y-auto', body: 'p-0 sm:p-0 overflow-hidden short:relative short:flex-none short:h-full' }">
  ```

  A swipe over the list scrolls the list first: the header leaves at the end of it, or when the swipe starts on a toolbar. Without `relative`
  words for a screen reader deep in the list make the panel longer. In `app.config.ts` only if every panel of the portal is such.

- **A finger presses 40 px.** Where it is the first pointer (`pointer: coarse`; a laptop with a touch screen has a mouse there and does not change),
  the entries of menus and of lists (`UNavigationMenu`, `USelect`, `USelectMenu`, `UInputMenu`, `UListbox`, `UDropdownMenu`, `UContextMenu`,
  `UCommandPalette`) are as high as that. `UButton`s in `UDashboardNavbar`, `UDashboardToolbar` and the foot of a window, tabs, switches, the cross of a
  window and the button of the menu look as before and take a press around them. In a toolbar and a foot a button gains 4 px up and down at most, so leave
  8 px between two rows of them; other buttons of a page are yours: `pointer-coarse:min-h-10`.
  - A `py-*` of your own in `:ui` wins. `[--press:0px]` on a container gives the sizes of a mouse back.
  - A list with `virtualize` keeps its rows: their heights are assigned.
  - Chromium gives a finger's press on plain text to the nearest button around it: a line of a cell that has nothing to press may open the menu of the
    row below. Leave some 10 px between such a line and somebody else's button, or make the line a press of its own.
- **Lists and panels on Reka** (`UPopover`, `USelectMenu`) measure space by `visualViewport`, and a rotated iPhone reports there as covered only the
  one strip above the keys: `--reka-*-available-height` is larger than the real one. A field inside such a panel is more reliable in a modal.
- A popover with a search on a phone held sideways gets a list of a few pixels, or hides its own field under the keyboard. Below 500 px of height give it
  `avoidCollisions: false`, a `sideOffset` that puts it 4 px from the top and `max-height: calc(100dvh - 8px)`.
- **`USlideover` with its own `top` and `bottom`**: the default height is `var(--view-h)`, and the panel will stick out of the window. Add `h-auto`.
- `maximum-scale=1` and `user-scalable=no` can be removed: they prevent zooming the page on Android, and the iPhone, which without them would zoom in on
  a field with small text, is stopped by the package itself.
- Your own `compoundVariants` in the `modal`, `slideover` and `toaster` theme come before the default ones. Change position and height in `:ui` in place.
- **If the project handles the insets itself** (an app inside a messenger, its own shell), set `stack: { mobile: false }`.
- **An installed app on iPhone and iPad stands still:** a finger on the header no longer drags the page (`overscroll-behavior: none` on `html`, only there). iOS sometimes brings such
  an app back from the background without its status bar, or starts it so: the page is as tall as the screen, scrolls, and is blurred under the clock. After a return the package gives up
  `viewport-fit=cover` until the next start; `--safe-bottom` keeps its value, so take the insets from the variables, never from `env()`. At a start that has never brought the bar, and
  the edges are kept. A start is no loss until five seconds have gone: every app takes the whole screen without insets until the bar comes.
- **Where the bar does not come, the page makes the room itself**, half a second after the loss, or 1.5 seconds after a start. If the last start had no bar either, the room is there before the app is drawn
  (`nuxt-stack:status-room` in `localStorage`, until a start that is in order); the bar then takes its place, and nothing moves on the screen. `--view-top` is the height of the bar then,
  `--view-h` the rest of the window, `--safe-bottom` the inset the phone does not tell of; `body` gets a padding at its top for a page without `UDashboardGroup`.
  It is given back as soon as the bar comes, and on its side. The numbers are those of an earlier start that was in order (`nuxt-stack:status-bars` in `localStorage`), and the usual ones until there was one: 47 and 34, 20 and 0 with a button.
  What you pin to the top yourself stands on `--view-top`, not on `0`; a page as tall as the window (`100svh`) takes `var(--status-room, 0px)` off, or it scrolls by that. The classes `h-*` and `min-h-*` with `svh`, `dvh` and `screen` do so by themselves. A place you count in `vh` takes it off too, `calc((100vh - var(--status-room, 0px)) * 0.2)`, or it moves when the bar comes.
- **How often it happens** stands in the log of requests, two lines each time:
  `/robots.txt?ios-status-bar=<lost|start>_<ms since the start>_<screen>_<document>_<window>_<visible>_<top>_<right>_<bottom>_<left>_<looked after, ms>_<window then>_<room the page made then, px>`;
  `start`: the bar had not come for five seconds. A start in order leaves one line until the app is closed, `ok_<ms until the bar was there>_<bar>_<bottom inset>`, with `_seen` at the end
  if it was there before the page looked. `_atonce` at the end of `start`: the room was there before the app was drawn. The looks of the other two are after 1000 and 5000 ms; a person who leaves sooner sends the last one then, with its own time.
- The status bar of the Home Screen app follows the theme. A known leftover: on an iPad where someone typed before the theme change, it keeps the previous color until restart.
- Headless Chromium can show the system zones too: `Emulation.setSafeAreaInsetsOverride({ insets: { left, right, bottom } })` over CDP. Only real WebKit
  shows the keyboard.

## Agreed exceptions

What is not on the list is not an exception: custom work only after the project owner agrees.

- **Emails:** mail clients understand only simple markup.
- **Scrollbars:** thin, and over the content where the system's own would take room. Nuxt UI has no such look, the [package](defaults.md)
  draws it. You do not need your own.
- **Viewing and editing an image:** zooming and panning the frame, a mask canvas, placing stress marks by clicking a letter, an image with a placeholder and
  a failure icon, a tile with a video frame.
- **Audio player** with a waveform; also, as a separate item, a drawn character. The buttons, speed and seeking controls around them must come from Nuxt UI.
- **Drag-and-drop reordering** of items and images.
- **Effects for a chat with a model:** send button glow, running border on the input field, card shine, "thinking" dots.
- **Long lists that `UScrollArea virtualize` cannot handle:** with sticky section headers and with input fields in rows.
- **A table that turns into cards on a narrow screen,** and file drop on the whole field with the words «можно» and «нельзя».
- **An icon-sized ring** (16–20 px) and a mini chart in a row of a long list: Unovis takes several times longer to draw dozens of such charts.
- **Country flag and service icon** in list rows: `UAvatar` is made for people and adds an extra wrapper to each row.
- **Third-party markdown with tables** (a library's release notes): `UEditor` loses them.
- **Code frame** on `UCard`, if `ui.prose` is turned off in the project: do not turn on the text theme for it alone.
- **Bottom tab bar and settings row** of an app inside a messenger, «name — value» pairs (`<dl>`).
- **The whole site**, if the owner has called it an exception themselves.

Filters above a list, when the filters are built on `UToggleGroup`, `UTabs` and `USelectMenu`, with their own counters, are Nuxt UI too: moving them to `FilterBar` is not required.
`UIcon` with `animate-spin`, markup inside slots and `:ui` are Nuxt UI, not an exception.
