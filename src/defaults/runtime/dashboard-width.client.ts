import { defineNuxtPlugin, useAppConfig } from 'nuxt/app'

interface Kept {
  size: number
  collapsed: boolean
  /** The width the project gave when this was written. */
  given?: number
}

/* Nuxt UI keeps the width of a sidebar beside its collapsed state, resizable or not, and what is kept wins. In `localStorage` it is there for
   good, so a new `default-size` of the project would reach nobody who has been here. A kept width stands only while the project gives the same.
   Functions, so not in the factory `defaultVariants` of the module: those are written into a file. */
const STORAGE = {
  serializer: {
    read: (text: string): unknown => JSON.parse(text),
    write: (state: Kept): string => {
      state.given ??= state.size
      return JSON.stringify(state)
    },
  },
  mergeDefaults: (kept: Partial<Kept> | null, own: Kept): Kept => ({
    ...own,
    ...kept,
    ...(kept?.given !== own.size && { size: own.size }),
    given: own.size,
  }),
}

export default defineNuxtPlugin(() => {
  /* Through `object`: each project has an `AppConfig` type of its own. */
  const config: object = useAppConfig()
  const { ui }: { ui?: { dashboardGroup?: { defaultVariants?: { storageOptions?: object } } } } = config
  const props = ui?.dashboardGroup?.defaultVariants
  if (props !== undefined) props.storageOptions ??= STORAGE
})
