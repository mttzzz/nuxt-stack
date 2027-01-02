/* What the code that runs on the page can do. Types only here: the project sees them too, and its check may lack the DOM. */

import type { LivePart } from '../../../realtime/types.ts'

/** One defect on the page. */
export interface Finding {
  rule: string
  /** Spot in markup without text, numbers, ids; a request or a color pair; `страница`: the fault is the page itself, not an element. */
  kind: string
  /** The place is recognizable without the page too: the element has `data-testid` or is in the menu, or it is a request or color pair. */
  isShared: boolean
  /** The element in words: the tag and what is written on it. */
  where: string
  what: string
  /** Which element of the page it is, for a picture of it. */
  spot?: number
  /** A picture of the element: a path from the project root. */
  picture?: string
}

/** A field or button that has been scrolled to. */
export interface Spot {
  /** Where to click. */
  x: number
  y: number
  kind: string
  isShared: boolean
  /** Label: a person recognizes the field by it. */
  name: string
  text: string
  /** What has been typed; empty for a button. */
  value: string
  isInvalid: boolean
  /** A dropdown in which nothing has been selected yet. */
  isUnset: boolean
  type: string
  role: string
  inputMode: string
  autocomplete: string
  isReadOnly: boolean
  maxLength: number
}

/** A query with tables in `meta.live`. */
export interface LiveRead {
  hash: string
  /** Its key as JSON. */
  key: string
  live: LivePart[]
  /** A message has marked it, and it will be read again. */
  isMarked: boolean
}

export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

/** What a page on a device says of the device. In boxes the visible part begins at `view.top`, not at zero, when the keyboard has moved it. */
export interface HeldScreen {
  width: number
  /** Of the window the page is laid out in: the keyboard does not change it. */
  height: number
  documentHeight: number
  scrollY: number
  view: { top: number; height: number; scale: number }
  /** What the system has over the page at each edge. */
  areas: Edges
  /** The page stands in a fixed shell, with scroll areas of its own. */
  isShell: boolean
}

/** One of the large parts of a page and where it stands. */
export interface Landmark {
  kind: string
  box: [left: number, top: number, width: number, height: number]
}

/** A button or a link of a bare icon that has a name. */
export interface BareIcon {
  /** Its place in the markup and its icon: the same one in another row is no news. */
  look: string
  kind: string
  /** In the menu or the header, the same on every page. */
  isShell: boolean
  spot: number
}

export interface PageApi {
  /**
   * `test`: the page as the test left it, notifications and loading on it are legitimate; `open`: an opened and ready page;
   * `layout`: only the placement on screen, `widths`: the same together with broken labels, `hints`: only the hints of empty fields
   * in what has opened over the page. `unmarked`: what the server has said without `data.code`, looked for on a page with languages.
   */
  measure: (what: 'test' | 'open' | 'layout' | 'widths' | 'hints', unmarked?: readonly string[]) => Finding[]
  /** The language of a page with `@nuxtjs/i18n`; `undefined`: a portal without the module, in Russian. */
  language: () => string | undefined
  /** Contrast and names, axe; `inside`: only the last opened dialog matching this selector. */
  axe: (inside?: string) => Promise<Finding[]>
  /** The height of a window in which nothing on the page has to be scrolled. */
  fullHeight: () => number
  /** Finishes everything that is moving: what must be measured is what will stay on screen. */
  finishAnimations: () => void
  /** Route of the open page as written in the router; without a router, the path. */
  route: () => string

  /** The app's error screen instead of the page: what it crashed with. */
  crash: () => string | undefined
  /** The page has settled: fonts are in place, no skeletons, the words have appeared. */
  isReady: () => boolean
  /** A portal without a theme switcher keeps its own theme. */
  setTheme: (theme: 'light' | 'dark') => void
  /** Lines of text on the screen. */
  lines: () => string[]
  isLoading: () => boolean

  /** Routes of the build, except redirects. */
  routes: () => string[]
  /** Route of an address; `undefined` if there is no such page. */
  resolve: (path: string) => string | undefined
  /** Links within the portal and the routes they lead to. */
  links: (inside?: string) => [route: string, path: string][]
  /** `false`: the gate of that page (`definePageMeta({ ability })`) has turned the person away. Any other failure is thrown. */
  push: (path: string) => Promise<boolean>

  /** Labels of visible and enabled elements; `isShell`: in the menu or header, the same on every page. */
  names: (selector: string) => { name: string; isShell: boolean }[]
  /** Scrolls to the visible element with this index. */
  spot: (selector: string, index: number) => Spot | undefined
  /** The user came back to the tab. */
  comeBack: () => void

  /** The button that submits the form: its number among `buttons`. */
  submit: (buttons: string, words: string) => number
  /** A spinner is turning on the button with this label, whether the button is enabled or not. */
  isBusy: (buttons: string, name: string) => boolean
  /** Open lists, menus and dialogs. */
  popups: () => Edges[]
  /** What stays pinned on scroll: how much space it ate and what is visible in the gap above it. */
  stickies: () => Finding[]
  /** The transparent empty area around a toast with these words catches clicks meant for the page. */
  toastBand: (words: string) => Finding | undefined

  /** Replaces the phone keyboard with a fake one: `visualViewport` obeys `keyboard`. */
  fakeKeyboard: () => void
  /** How many pixels of the window are left above the keyboard; `null` means it was closed. */
  keyboard: (visible: number | null) => void
  /** The focused field went under the keyboard: where it is. */
  hiddenField: (visible: number) => string | undefined
  /** Leaves the field in focus, as a tap outside of it does. */
  leave: () => void
  /** Resizing the page would show what no phone shows: an anchored popup is open, or a keyboard or a notch is drawn over the window. */
  isSkewed: () => boolean
  /** Shows the element of a finding and outlines it; its box in the window, or `undefined` if it is gone. */
  frame: (spot: number) => Edges | undefined
  unframe: () => void
  /** Where the element of a finding is in the window now, scrolled into it unless a keyboard is open. */
  boxOf: (spot: number) => Edges | undefined
  /** Addresses of failed reads that the project has marked as silent about their failure. */
  silentReads: () => string[]
  /** Where the project has live messages: reads on the screen that name neither their tables nor a reason not to be live. */
  unnamedReads: () => string[]

  /** `provideRealtime` has been called: somebody hears of the tables. */
  isListening: () => boolean
  /** The reads on the screen that name their tables. */
  liveReads: () => LiveRead[]
  /** Reads one of them again, by its `hash`; `false`: another query has read at the same moment, whose requests cannot be told apart. */
  rereadAlone: (hash: string) => Promise<boolean>

  held: () => HeldScreen
  /** Where a finger can take the page by its header; `undefined`: no header is pinned. */
  grip: () => { x: number; y: number } | undefined
  /** How far the page or its shell stands from its place now. */
  moved: () => number
  /** A page that stands in a shell and yet has somewhere to go. */
  unstill: () => Finding[]
  /** What lies under the status bar, the notch, a round corner or the bar at the bottom. `above`: from the top of the screen to the page. */
  underEdges: (place: { above: number; screen: { width: number; height: number }; radius: number }) => Finding[]
  /** The page has put the focus into a field by itself: on a phone the keyboard covers half of what was opened. */
  uninvited: () => Finding[]
  landmarks: () => Landmark[]
  /** The header that stays at the top: how it is called. */
  header: () => string | undefined
  /** With the keyboard open: the focused field, its window, the button that sends it, the header. `bottom`: where the keyboard begins. */
  typing: (bottom: number, header: string | undefined) => Finding[]
  /** Bare icons that can be seen, one of each look, without those the project wants silent (`data-hint=""`). */
  bareIcons: () => BareIcon[]
  /** Scrolls to the element and says where its middle is; `undefined`: it is gone or lies under something. */
  aimAt: (spot: number) => Promise<{ x: number; y: number } | undefined>
  /** Tooltips that stand on the page now. */
  countTooltips: () => number
  /** The mouse is on this icon and has called up so many tooltips: what is wrong with that. */
  verdictOnHint: (spot: number, count: number) => Finding | undefined

  /** Presses the element from a script, where a finger would take a second. */
  poke: (selector: string, index: number) => void

  /** Rules that have a deliberate breakage. */
  plants: () => string[]
  /** Inserts the breakage into the body of the open page. */
  plant: (rule: string) => void
  unplant: () => void
}
