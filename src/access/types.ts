export interface AccessOptions {
  /** Where to redirect from a page the user has no permission for. If that one is not allowed either,
   *  the 403 error page is shown. By default the 403 page is shown immediately. */
  deniedRedirect?: string
  /** Addresses of pages open to everyone that have nowhere to put `definePageMeta`: a module added them. `'/docs'` also covers `/docs/**`
   *  of the same page; for the project's own pages use `definePageMeta({ access: 'public' })`. */
  publicPages?: string[]
  /** `false`: the application itself sends the "who is signed in" request once it has loaded. By default
   *  it goes out along with the HTML. Turn it off if the Better Auth endpoints are not at `/api/auth` or the
   *  client asks with its own headers: nobody needs the early response there. */
  earlySession?: false
}

/** `definePageMeta({ access })`: a page open to everyone. Without it, signed-in users only. The field itself
 *  is declared in `/access/client`: this file is also read by the Nuxt config, where there is no `nuxt/app`. */
export type PageAccess = 'public'
