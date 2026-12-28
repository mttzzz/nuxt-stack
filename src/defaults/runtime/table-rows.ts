import { defineNuxtPlugin, useAppConfig } from 'nuxt/app'

import { giveRowKey } from './row-key.ts'

/* A function, so not in the factory `defaultVariants` of the module: those are written into a file. */
export default defineNuxtPlugin(() => {
  /* Through `object`: each project has an `AppConfig` type of its own. */
  const config: object = useAppConfig()
  const { ui }: { ui?: { table?: { defaultVariants?: object } } } = config
  const props = ui?.table?.defaultVariants
  if (props !== undefined) giveRowKey(props)
})
