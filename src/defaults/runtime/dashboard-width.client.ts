import { defineNuxtPlugin, useAppConfig } from 'nuxt/app'

interface Kept {
  size: number
  collapsed: boolean
  /** The width the project gave when this was written. */
  given?: number
  /** How this page began: a state that differs from it is a choice of the person. */
  begun?: boolean
  isChosen?: boolean
}

/* A large tablet held upright is wide enough for the sidebar to stand beside the page, and then leaves the page less room than a small tablet
   has, where the menu is a drawer. There it begins as icons, until the person opens it. */
const beginsNarrow = (): boolean =>
  matchMedia('(pointer: coarse) and (orientation: portrait) and (min-width: 64rem)').matches

/* Nuxt UI keeps the width of a sidebar beside its collapsed state, resizable or not, and what is kept wins. In `localStorage` it is there for
   good, so a new `default-size` of the project would reach nobody who has been here. A kept width stands only while the project gives the same.
   Functions, so not in the factory `defaultVariants` of the module: those are written into a file. */
const STORAGE = {
  serializer: {
    read: (text: string): unknown => JSON.parse(text),
    write: (state: Kept): string => {
      state.given ??= state.size
      /* The first visit: Nuxt UI writes what the project gave, and goes on with this very object. */
      if (state.begun === undefined) {
        if (beginsNarrow()) state.collapsed = true
        state.begun = state.collapsed
      }
      if (state.collapsed !== state.begun) state.isChosen = true
      /* What the tablet has decided is not kept: turned on its side, it begins with the words. */
      return JSON.stringify({ ...state, ...(!state.isChosen && beginsNarrow() && { collapsed: false }) })
    },
  },
  mergeDefaults: (kept: Partial<Kept> | null, own: Kept): Kept => {
    const collapsed = (kept?.isChosen !== true && beginsNarrow()) || (kept?.collapsed ?? own.collapsed)
    return {
      ...own,
      ...kept,
      ...(kept?.given !== own.size && { size: own.size }),
      given: own.size,
      collapsed,
      begun: collapsed,
    }
  },
}

export default defineNuxtPlugin(() => {
  /* Through `object`: each project has an `AppConfig` type of its own. */
  const config: object = useAppConfig()
  const { ui }: { ui?: { dashboardGroup?: { defaultVariants?: { storageOptions?: object } } } } = config
  const props = ui?.dashboardGroup?.defaultVariants
  if (props !== undefined) props.storageOptions ??= STORAGE
})
