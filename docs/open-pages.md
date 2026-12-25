# Public pages rendered by the server

An app behind sign-in is an SPA: a guest gets an empty page, and JavaScript draws the sign-in or the card from a link when it arrives. `stack.openPages` names the pages
that arrive as ready HTML; other addresses respond as before.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  ssr: false,
  stack: {
    access: true,
    openPages: { '/auth/signin': 'form', '/cards/**': 'document' },
  },
})
```

`ssr: false` stays: only the addresses in the list are rendered. The running server renders them, not the build: the build needs no environment, and the CDN address and public settings are those the
server was started with. The setting adds about 1.5 KB (brotli) of hydration code to every page of the app.

Before you turn it on, set the language of the page, `app.head.htmlAttrs.lang`: `formPage` and `documentPage` fail a page without `<html lang>`.

## `'form'` — a form in HTML, the app starts on top

For the sign-in page. A guest sees the form at once and can just type, without a click: the drawn field has `autofocus`, and `SignInForm` from `/sign-in/form` keeps what was
typed or filled in by a password manager before the app started. The address is exact, without `*`.

- **One page for all guests.** It is drawn when the first one comes and lives as long as the process, and holds nothing of anyone: no cookie, no header, no host name. It
  goes out for the address itself, with `?redirect=`, and with what counters add to a link (`utm_*`, `fbclid`, `gclid`, `yclid`, `ysclid`, `msclkid`).
- **A signed OAuth connection (`?sig=…`) is drawn for its request**, so that the page can say who is asking: at most four at once, the rest get the shell.
- **Any other parameter gets the shell**, as without `openPages`: the package does not guess whether your page reads it, and never shows a page drawn without it. So does a
  load tried again after a failure (`?sdg-retry=`).
- **If it fails to render, the previous shell is served, and the app draws the form.** This happens on an error, on a page without an input field, and if the first rendering takes longer than a second. The error is
  a single `[open-pages]` record in Sentry, and the next attempt is in a minute. In dev the error is visible as usual.
- Whoever has a session cookie also gets the shell: the app immediately takes a signed-in user to where they were going.
- **`app.vue`, middleware and plugins without `.client` run on the server for this page, and nothing there is ever released.** There is no `window`, `document` or
  `localStorage`, and Vue's server renderer runs neither `onUnmounted` nor `onScopeDispose`: subscribe to whatever outlives a request (a bus, a store, a timer of a
  module) in `onMounted` or under `import.meta.client`. `useSession()` of Better Auth subscribes to nothing there. A `'document'` page runs all this on every request.
- **A notice that a global middleware raises before the app has started is a hydration mismatch**: the drawn HTML does not have it. Raise it in `onNuxtReady`.
- **A hydrated app has no `data-v-app`**: a test or a tool waits for something of the page itself.
- The HTML does not know the theme: the script of `@nuxtjs/color-mode` puts the class on `<html>` before the first frame. Choose the logo for the dark theme with `dark:` classes, not with `useColorMode()`.

### A guest on a closed page

If the list has `/auth/signin` and `stack.access` is on, the server itself sends a guest from a closed page to sign-in, with the same `?redirect=` that `signInRedirect` writes: the app is no longer
downloaded for this.

- A guest is a page opening (`Accept: text/html`, a test has to send it) without a `….session_token` cookie; the name prefix is any. With an expired session everything is as before: the app decides.
- Open pages are `definePageMeta({ access: 'public' })` and `stack.access.publicPages`. **A page that is opened by a condition in your middleware
  (`signInRedirect(to, { required })`) is closed for the server: give it `access: 'public'`.** The value itself must be a string, not an expression.
- Endpoints, files, webhooks and addresses without a page are not affected.
- The fragment of `/users#section` never reaches the server and is lost on the way through sign-in.

## `'document'` — ready HTML without a single script

For a page opened from a link in a messenger: it is readable in any browser and on any network, whatever fails in the scripts. The pages are ordinary ones, in `app/pages`; a link to such a page from
the app opens with a full load.

- **The page has no scripts at all, except those marked `data-stack-keep`:** none of the app, the modules or the package, and nothing appended by your plugin. Script preloading
  and the manifest go away with them. The title, `<meta>`, icons and styles remain.

  ```ts
  useHead({ script: [{ innerHTML: GALLERY, tagPosition: 'bodyClose', 'data-stack-keep': 'gallery' }] })
  ```

- If the page does not need the styles of the whole app, mark your own `<style>` with `data-stack-keep`: the other styles and fonts will go, and the first frame does not wait for them. Nuxt's own `@view-transition` goes with them.
- The error page at these addresses (404, 500) is also rendered by the server, also without scripts. **`error.vue` runs on the server only for them**, so it must not read `window`;
  on other addresses the app shows the error. `future: { compatibilityVersion: 5 }` is required: without it the build fails and says so.
- There is no one to repeat a request: on `useFetch` of such a page set `retry: 1`, otherwise a single dropped database connection already means an error page.
- There is no dark theme: a script sets its class. If you need it, use `@media (prefers-color-scheme: dark)` styles or the `dark` class through `useHead`.
- `UIcon` with `mode="svg"`: otherwise the mask styles travel along with the icon.

## Verification — `/test/open-pages`

One line per address, against the built server:

```ts
import { documentPage, formPage } from '@mttzzz/nuxt-stack/test/open-pages'

test('вход', () => formPage(`${stack.host}/auth/signin`))
test('карточка', () => documentPage(`${stack.host}/cards/1`, { text: 'Кухня', scripts: ['gallery'] }))
test('карточки нет', () => documentPage(`${stack.host}/cards/0`, { text: 'Карточка не найдена', status: 404 }))
```

`formPage`: the input, the `<title>` and the language of the page came in the HTML. `documentPage`: the status, the `<title>`, the text, exactly the named scripts (values of
`data-stack-keep`, in order), no script of the app, `<html lang>`, no manifest, and on a page with styles of its own no styles or fonts of the app.

[`check:live`](release.md#is-the-site-alive--checklive) runs `formPage` on every `'form'` address of the deployed site: a form the server fails to draw is seen nowhere else,
guests get the shell and wait for the app.
