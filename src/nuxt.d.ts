/* Nitro 3 types in Nuxt hooks and options (`nitro:init`, `nuxt.options.nitro`). Only the check of the package itself needs them: a consumer
   gets them from its `.nuxt`. */
/// <reference types="@nuxt/nitro-v3-server/augments" />

/* Nuxt templates that exist only in a project build. */
declare module '#build/layouts' {
  const layouts: Record<string, Record<string, unknown>>
  export default layouts
}
declare module '#build/middleware' {
  export const namedMiddleware: Record<string, unknown>
}

/* Components the package imports from `#components` in `.ts`: the module itself exists only in a project build. */
declare module '#components' {
  import type { Component } from 'vue'

  export const UButton: Component
}
