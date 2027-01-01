import { addPlugin, createResolver, hasNuxtModule } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { LIST_STATUS } from '../list-status.ts'
import { setupPackageClasses } from './package-classes.ts'
import { NAVBAR } from './runtime/visible-area.ts'
import { addTheme, type Theme } from './ui-theme.ts'

/* FOR A FINGER what is pressed is 40 px (`--press`, runtime/screens.css); a mouse finds everything as Nuxt UI has it. Entries of menus and
   lists grow by their padding, so a `py-*` of the project replaces ours. */
const roomy = (own: string, line: string): string => `py-[max(${own},(var(--press)_-_${line})/2)]`
const roomyItems = {
  size: {
    xs: { item: roomy('0.25rem', '1rem') },
    sm: { item: roomy('0.375rem', '1rem') },
    md: { item: roomy('0.375rem', '1.25rem') },
    lg: { item: roomy('0.5rem', '1.25rem') },
    xl: { item: roomy('0.5rem', '1.5rem') },
  },
}
/* `virtualize` assigns the heights of rows. */
const NOT_ROOMY = '[--press:0px]'

/* Buttons look as before, and the area around them takes the finger. Areas do not overlap: in a row they grow up and down only, and in the
   header of a page by half of the gap to each side. */
const GROWN = '(100%_-_var(--press))/2'
const PRESSED = 'is(a,button):is([data-slot=base],[data-slot=item])'
const areaOfRow = (grown: string): string =>
  [
    `pointer-coarse:[&_:${PRESSED}:not(.absolute,.fixed,.sticky)]:relative`,
    `pointer-coarse:[&_:${PRESSED}]:after:absolute pointer-coarse:[&_:${PRESSED}]:after:inset-x-0`,
    `pointer-coarse:[&_:${PRESSED}]:after:inset-y-[min(0px,${grown})]`,
  ].join(' ')
/* Where the project may put a second row under the first. */
const AREA = areaOfRow(`max(-0.25rem,${GROWN})`)
const HALF_GAP = 'after:-inset-x-[0.1875rem]'
const HEADER_WIDTH = 'min-w-[calc(var(--press)_-_0.375rem)]'
const headerArea = [
  areaOfRow(GROWN),
  `pointer-coarse:[&>:${PRESSED}]:${HALF_GAP}`,
  `pointer-coarse:[&_:${PRESSED}]:${HEADER_WIDTH}`,
  `pointer-coarse:[&_:${PRESSED}:has(>[data-slot=leadingIcon]:only-child)]:justify-center`,
].join(' ')

/* In Nuxt UI the select list is as wide as the field, and long names are truncated until they look
   identical. It grows to fit the longest one, but no wider than the screen; whatever does not fit wraps:
   similar records differ in their last words. */
const selectSlots = (component: 'select' | 'combobox') => ({
  content: `w-max min-w-(--reka-${component}-trigger-width) max-w-[min(calc(100vw-1rem),48rem)]`,
  itemLabel: 'text-clip whitespace-normal wrap-anywhere',
  itemDescription: 'text-clip whitespace-normal wrap-anywhere',
})
const comboboxTheme: Theme = {
  /* A list of headings is an empty list to Nuxt UI: it would write «Нет данных» above «Загрузка…». */
  slots: { ...selectSlots('combobox'), empty: `[&:has(~*_.${LIST_STATUS})]:hidden` },
  /* `virtualize` does not measure row heights, it assigns them: a wrapped second line would overlap the next row. */
  variants: {
    ...roomyItems,
    virtualize: {
      true: {
        viewport: NOT_ROOMY,
        itemLabel: 'truncate whitespace-nowrap',
        itemDescription: 'truncate whitespace-nowrap',
      },
    },
  },
}

/* A long body pressed the head and the foot of a window down to one line, and a title of two went over their edges. The cross lies over the
   head: a title right before it keeps clear of it. On a low screen all of them are lower (runtime/screens.css), and while something is typed
   there, the line under the title gives its place to the field. */
const windowSlots = {
  header: 'shrink-0 py-(--window-bar-y)',
  body: 'py-(--window-body-y) sm:py-(--window-body-y)',
  footer: `shrink-0 py-(--window-bar-y) ${AREA}`,
  wrapper: 'has-[+[data-slot=close]]:pe-10 sm:has-[+[data-slot=close]]:pe-8',
  description: 'short:in-data-[nuxt-stack-typing]:hidden',
  close: `top-(--window-bar-y) pointer-coarse:after:absolute pointer-coarse:after:inset-[min(0px,${GROWN})]`,
}
/* The empty table's cell is as wide as the whole table, and on a phone words centered in it go off the screen edge. `left: 50%` on a sticky
   block is computed from the visible part, the translate brings its center back there, and the negative margin keeps it from hitting the
   cell edge. Percentages in the width do not stretch the table. A string without a block gets no shift: `transform` has no effect on it. */
const inView = ['sticky', 'left-1/2', 'ml-0', '-mr-[100%]', 'w-[min(100%,calc(100vw-2rem))]', '-translate-x-1/2']
  .map((name) => `[&>:not(span)]:${name}`)
  .join(' ')

/* A phone header is one row: a button with an icon shows only the icon, its words stay for a screen reader, and the title takes the freed room.
   What cannot be taken back keeps its words and gives up the icon instead: a button of the `error` colour, a submit, and the one marked
   `data-worded`. A badge is not a button and keeps its words too. */
const WORDED = '[data-worded],[type=submit],[class*=-error]'
const BUTTON = `&_:is(a,button)[data-slot=base]:not(${WORDED}):has(>[data-slot=leadingIcon]`
const iconOnly = [
  /* A square button has no words and one padding for all sides (`p-*`): narrowed, a round one would become an oval. */
  `max-sm:[${BUTTON}):not([class*='_p-'])]:px-1.5`,
  `max-sm:[${BUTTON})>[data-slot=label]]:sr-only`,
  /* Words written into the slot are bare text, which no selector reaches: a zero font hides them, and screen readers still read them. */
  `max-sm:[${BUTTON})]:text-[0px]`,
  `max-sm:[${BUTTON}:last-child)]:gap-0`,
  `max-sm:[${BUTTON})]:justify-center`,
  /* Not the spinner: it stands in the same place. */
  `max-sm:[&_:is(${WORDED}):has(>[data-slot=label])>[data-slot=leadingIcon]:not(.animate-spin)]:hidden`,
].join(' ')

/* The active tab or step is in view when the page opens: by `scroll-initial-target` where the browser knows it, elsewhere by the plugin that
   listens for this animation. */
const ACTIVE =
  'data-[state=active]:[scroll-initial-target:nearest] data-[state=active]:[animation:nuxt-stack-active_1ms]'

/* A popover higher than the window cuts off its lower part for good. A list in it that scrolls by itself, alone or in a column under a heading
   (`UCommandPalette` is two columns deep), would get a second bar beside its own: the content is a column then, and the list shrinks to what is
   left. `:where`: the project's own `min-h-*` wins. */
const SCROLLER = ':is(.overflow-y-auto,.overflow-auto)'
const OWN_SCROLL = `has-[>${SCROLLER},>.flex-col>${SCROLLER},>.flex-col>.flex-col>${SCROLLER}]`
const popoverContent = [
  'max-h-(--reka-popover-content-available-height) overflow-y-auto',
  `${OWN_SCROLL}:flex ${OWN_SCROLL}:flex-col [:where(&>.flex-col)]:min-h-0`,
].join(' ')

const THEME: Theme = {
  popover: { slots: { content: popoverContent } },
  dashboardNavbar: {
    slots: {
      /* With the keyboard on a low screen the header would be all there is above the field. */
      root: `${NAVBAR} short:in-data-[nuxt-stack-typing=page]:hidden`,
      /* Up to three lines. The clamp is a plain class, so a project's `line-clamp` replaces it. A title of several elements stays a row, and only
         a bare title or a wrapper's text span wraps: a title of the project's own markup would grow past the header. */
      title: [
        'max-sm:text-sm max-sm:leading-tight max-sm:line-clamp-3 max-sm:not-has-[*]:whitespace-normal max-sm:has-[>*+*]:flex',
        'max-sm:[&>span:not([data-slot],:has(*),.truncate)]:whitespace-normal max-sm:[&>span:not([data-slot],:has(*),.truncate)]:line-clamp-3',
      ].join(' '),
      /* In a header with more than it has room for the buttons on the right reach over the one that opens the menu, and with their area around
         them they would take its presses. */
      left: `${headerArea} *:data-[slot=toggle]:z-1`,
      right: `${iconOnly} ${headerArea}`,
    },
  },
  dashboardToolbar: { slots: { root: AREA } },
  /* The body of a panel is a column, and in a low window a card or an alert, which cuts what does not fit, was squeezed there: its last button
     could not be reached, as there was nothing to scroll. One with a scroller inside is meant to shrink. */
  dashboardPanel: {
    slots: { body: `[:where(&>[data-slot=root].overflow-hidden:not(:has(${SCROLLER})))]:shrink-0` },
  },
  dashboardSidebarToggle: {
    base: [
      `relative justify-center pointer-coarse:${HEADER_WIDTH} pointer-coarse:after:absolute`,
      `pointer-coarse:${HALF_GAP} pointer-coarse:after:inset-y-[min(0px,${GROWN})]`,
    ].join(' '),
  },
  /* Tabs that do not fit scroll sideways: squeezed, their labels shrank to nothing. At any width of the window: a side menu leaves a laptop's
     page as narrow as a tablet. The edge that hides some fades (`reveal-active.css`), and the active one stands clear of it. A finger may press
     the padding of the list too, so the row stays as high as it was. */
  tabs: {
    variants: { orientation: { vertical: { trigger: 'min-h-(--press)' } } },
    compoundVariants: [
      {
        orientation: 'horizontal',
        class: {
          root: 'min-w-0',
          list: 'nuxt-stack-tabs overflow-x-auto scroll-px-8',
          trigger: `shrink-0 min-h-[calc(var(--press)_-_0.5rem)] ${ACTIVE}`,
        },
      },
      {
        orientation: 'horizontal',
        variant: 'pill',
        class: {
          trigger: 'pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1',
        },
      },
      /* A scrolling box cuts off the underline of link tabs: the line becomes an inner shadow, the layout stays; a project that
         set or took away the line itself gets none. The focus ring is drawn inside, as a project may take the list's padding away. */
      {
        orientation: 'horizontal',
        variant: 'link',
        class: {
          list: 'mb-0 border-b-[0px] not-[.border-0,.border-b-0,.border-b,.border-none]:shadow-[inset_0_-1px_0_var(--ui-border)]',
          indicator: 'bottom-0',
          /* `before`: `after` is the line of Nuxt UI. */
          trigger:
            'focus-visible:-outline-offset-3 pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-1',
        },
      },
    ],
  },
  /* On a light page the words of a warning are dark amber; its icon stays the palette's yellow. Zero specificity: any class of the project
     wins. */
  alert: {
    compoundVariants: ['soft', 'subtle'].map((variant) => ({
      color: 'warning',
      variant,
      class: { icon: 'not-dark:[:where(.text-warning>&)]:text-warning-500' },
    })),
  },
  modal: { slots: windowSlots },
  slideover: { slots: windowSlots },
  /* The tooltip is a single line with no width limit: long text stretched across the whole screen. `text-clip` removes its `truncate`. */
  tooltip: {
    slots: {
      content: 'h-auto min-h-6 max-w-64',
      text: 'text-clip whitespace-pre-line wrap-anywhere text-pretty',
    },
  },
  select: { slots: selectSlots('select'), variants: roomyItems },
  dropdownMenu: { variants: roomyItems },
  contextMenu: { variants: roomyItems },
  /* Lies in the settings row by row, 20 px high, and its label is not always beside it. */
  switch: {
    slots: { base: `relative pointer-coarse:after:absolute pointer-coarse:after:inset-[min(0px,${GROWN})]` },
  },
  listbox: { variants: { ...roomyItems, virtualize: { true: { content: NOT_ROOMY } } } },
  commandPalette: { variants: { ...roomyItems, virtualize: { true: { viewport: NOT_ROOMY } } } },
  selectMenu: comboboxTheme,
  inputMenu: comboboxTheme,
  table: { slots: { empty: inView, loading: inView } },
  /* With the package's `/sidebar/top` collapsed inside, the header is a column: taller than its fixed height, and without the side padding,
     which leaves less than a button of 4rem. Other headers stay as they are. Collapsed, the padding of the body and the footer is Nuxt UI's own,
     whatever the project gave the open sidebar: with more of it, often on a wide screen only, the mark of the open page is narrower than its
     icon. `!`: a padding by the width of the window comes later in the styles.
     In the drawer of a low screen the foot goes along with the menu, only the head stays: pinned, the two leave room for five entries. */
  dashboardSidebar: {
    slots: {
      content: 'short:overflow-y-auto short:scroll-pt-(--ui-header-height)',
      header: 'has-data-[nuxt-stack-sidebar-top=collapsed]:h-auto has-data-[nuxt-stack-sidebar-top=collapsed]:px-0',
      body: 'in-data-[collapsed=true]:px-4!',
      footer: 'in-data-[collapsed=true]:px-4! in-data-[collapsed=true]:justify-center',
    },
    variants: {
      menu: {
        true: {
          header: 'short:sticky short:top-0 short:z-1 short:bg-inherit',
          body: 'short:flex-none short:overflow-visible',
        },
      },
    },
  },
  /* Collapsed, everything stands in the middle of the sidebar. Nuxt UI puts the icons at the left edge of their boxes, which is the middle
     only in a box as narrow as the sidebar leaves with its own padding. */
  dashboardSearchButton: { variants: { collapsed: { true: { base: 'justify-center' } } } },
  /* A collapsed menu is icons only, and Nuxt UI hides the words from a screen reader too. `block`: next to `sr-only` its `hidden` would stay.
     The list of a group is as high as the window lets it. */
  navigationMenu: {
    variants: {
      orientation: {
        horizontal: { link: roomy('0.375rem', '1.25rem'), childLink: roomy('0.5rem', '1.25rem') },
        vertical: { link: roomy('0.375rem', '1.25rem'), childLink: roomy('0.375rem', '1.25rem') },
      },
    },
    compoundVariants: [
      {
        orientation: 'vertical',
        collapsed: true,
        class: {
          link: 'justify-center pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-inset-x-1',
          linkLabel: 'block sr-only',
          content: 'max-h-(--reka-popover-content-available-height) overflow-y-auto',
        },
      },
    ],
  },
  stepper: {
    /* The hidden screen reader line "Step 2 of 5" is hardcoded in English in reka-ui; the screen reader reads the steps themselves anyway. */
    slots: { root: '[&>[role=status]]:hidden' },
    /* A horizontal stepper that does not fit scrolls sideways, its titles whole words and apart; the top padding keeps the focus ring
       whole. The scroll padding shows the neighbours of the active step: the next one is pressed most. */
    compoundVariants: [
      {
        orientation: 'horizontal',
        class: { header: '-mt-1 overflow-x-auto scroll-px-20 pt-1', item: `px-1 ${ACTIVE}` },
      },
    ],
  },
  /* The area of the notices is 16 px taller than they are and would take the clicks there; the notices themselves have their own `pointer-events-auto`. */
  /* The cross of a notice is 20 px: a finger gets the room around it. */
  toast: { slots: { close: 'relative after:absolute after:-inset-2.5' } },
  toaster: { slots: { viewport: 'pointer-events-none' } },
}

/* Props of Nuxt UI components. They are read from `appConfig`, where a project's `app.config.ts` is merged on top key by key, and a prop
   given in the template wins over both. */
const PROPS = {
  /* A collapsed sidebar and the width of a panel are kept in a session cookie otherwise: a closed browser loses them. */
  dashboardGroup: { storage: 'local' },
  /* For a collapsed menu: an icon says its words, and a group opens by a press. Its own `popover` opens on hover, which a finger and the
     keyboard do not have. */
  navigationMenu: { tooltip: true, popover: { mode: 'click' } },
  /* The place for the key of a row, which is a function: `runtime/table-rows.ts` puts it here. */
  table: {},
}

function addProps(nuxt: Nuxt): void {
  /* `ui` is declared by Nuxt UI: in a project without it the two types would have nothing in common, which is an error. */
  const own: object = nuxt.options.appConfig
  const appConfig: { ui?: Record<string, { defaultVariants?: object } | undefined> } = own
  const ui = (appConfig.ui ??= {})
  for (const [component, props] of Object.entries(PROPS)) {
    const theme = (ui[component] ??= {})
    theme.defaultVariants = { ...props, ...theme.defaultVariants }
  }
}

/**
 * The default look of Nuxt UI, and number fields: the mouse wheel does not change them, a point works in place of a comma. Whatever the
 * project set in its `app.config.ts` and styles takes precedence.
 */
export function setupInterface(nuxt: Nuxt, { hasThumbs, without }: { hasThumbs: boolean; without: string[] }): void {
  const runtime = createResolver(import.meta.url)
  addPlugin({ src: runtime.resolve('./runtime/number-field.client.ts'), mode: 'client' })
  if (!hasNuxtModule('@nuxt/ui', nuxt)) return
  /* On the server too: a page rendered there has to have the same rows. */
  addPlugin(runtime.resolve('./runtime/table-rows.ts'))
  addPlugin({ src: runtime.resolve('./runtime/reveal-active.client.ts'), mode: 'client' })
  addPlugin({ src: runtime.resolve('./runtime/collapsed-menu.client.ts'), mode: 'client' })
  addPlugin({ src: runtime.resolve('./runtime/quiet-links.client.ts'), mode: 'client' })
  addPlugin({ src: runtime.resolve('./runtime/dashboard-width.client.ts'), mode: 'client' })
  if (hasThumbs) {
    addPlugin({ src: runtime.resolve('./runtime/scrollbar.client.ts'), mode: 'client' })
    /* Nuxt would have every browser fetch it in advance, a phone too. */
    nuxt.hook('build:manifest', (manifest) => {
      for (const file of Object.values(manifest)) {
        if (file.src?.endsWith('defaults/runtime/scrollbar-thumbs.ts')) file.prefetch = false
      }
    })
  }
  nuxt.options.css.unshift(
    runtime.resolve('./runtime/scrollbar.css'),
    runtime.resolve('./runtime/status-colors.css'),
    runtime.resolve('./runtime/reveal-active.css'),
    runtime.resolve('./runtime/quiet-links.css'),
  )
  addTheme(THEME, nuxt)
  setupPackageClasses(nuxt, without)
  addProps(nuxt)
}
