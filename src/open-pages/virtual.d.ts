/* The module that setup.ts writes. */
declare module '#nuxt-stack/open-pages' {
  /** Nuxt's own renderer. */
  export const renderer: { fetch: (request: Request) => Promise<Response> }
  /** The `'form'` addresses. */
  export const forms: readonly string[]
  /** Addresses of pages only for logged-in users and pages open to all. `undefined`: the app redirects guests. */
  export const guests: { closed: RegExp; open: RegExp } | undefined
  /** `undefined`: a portal without `@nuxtjs/i18n`. */
  export const languages:
    | {
        each: Readonly<Record<string, { language: string }>>
        first: string
        detection?: { cookie: string; fallback?: string }
      }
    | undefined
}
