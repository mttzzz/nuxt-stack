# New version in the tab and unknown `/api/**`

## New version in the tab — `/version`

An open tab learns of a rollout on its own: the package's polling replaces Nuxt's polling and survives a network failure. Without a single line in the project, the next
navigation to another page is a full load; `useNewVersion` adds a notice and decides when reloading is not allowed. You must implement the notice itself in your project.

```vue
<!-- app/app.vue -->
<script setup lang="ts">
import { useNewVersion } from '@mttzzz/nuxt-stack/version'

const toast = useToast()
const uploading = useState('uploading', () => false)

useNewVersion({
  notify({ reload }) {
    toast.add({
      id: 'new-version',
      title: 'Вышла новая версия',
      duration: 0,
      actions: [{ label: 'Обновить', onClick: () => reload() }],
    })
  },
  /* Only what the package does not see: here, your own `XMLHttpRequest`. It does see an upload through `/uploads/client`. */
  isSaving: () => uploading.value,
})
</script>
```

- **«Обновить» does not abort a write that is still in progress.** The package counts writes through `$fetch` and `fetch` itself: everything except GET, HEAD and `keepalive`.
  If pressed in the middle of a write, `reload()` answers `false`, and the page reloads itself when the write finishes; if the write fails, the page stays with what was typed,
  and `notify` is called again. A navigation or an error in the middle of a write does not reload the page either.
- Polling is once a minute in a visible tab and on return to it (no more often than once per 15 s): `builds/latest.json` from the CDN, or from the app's own address without `app.cdnURL`.
- Before calling `notify` or reloading, the tab sends four HEAD requests for its own page: all pods must name one and the same new build
  (`x-app-build-id`). In the middle of a rollout nothing happens.
- A different build in an `/api/**` response is a reason to check the pods immediately: this is how a rollback of a rollout and an endpoint that no longer exists become visible.
- If `latest.json` still names the tab's own build (a rollback or the start of a rollout), the tab believes a different one only from the second identical
  check, no sooner than a minute later.
- A full-load navigation happens only when the path changes: search, filters and panels in the query do not touch the page. The previous page is unmounted first, and
  the new one is not rendered in the old document and sends no requests, so after your `onBeforeRouteLeave` the browser does not ask again.
- If rendering breaks (setup, render, a component update or load) while there is a new build, the page reloads, once per build and only if
  `useNewVersion` has been called. After such an error the pods are checked immediately, even if a poll has just run. An error from an event handler, a `watch` or a hook, and a request failure (`describeFailure(error).kind` is not `bug`), do not
  reload the page: `notify` remains. The same goes for an error that `<NuxtErrorBoundary>` showed as a block: what was typed next to it stays intact.
- A tab half a day old or more that has been hidden for ten minutes loads the new build by itself, at a random moment within half an hour. It
  stays if something was typed on the page, a window is open, a sound is playing, a write is on its way, `holds` or `canReload('hidden')` say no,
  or the pods do not answer. So it happens twice a day at most, however often you roll out.
- `await whenBuildChecked()` is `'current'` or `'outdated'`, a fresh answer for code that gets data from the server bypassing requests (a socket). If
  `latest.json` names a different build but all pods answer with the tab's build (the rollout was rolled back), it is `'current'`.

Pitfalls:

- There is one place for toasts on all screens: we do not raise it above a dialog's buttons; the person closes the toast. So a persistent one (`duration: 0`) needs
  a close cross that a finger can hit: in Nuxt UI it is 16 px, and
  `toast: { slots: { close: "relative before:absolute before:-inset-3.5 before:content-['']" } }` enlarges its tap area. In a toast with `orientation: 'horizontal'` the button
  sits right against the cross, so check the area there. The invisible region around a toast must not catch clicks:
  `toaster: { slots: { viewport: 'pointer-events-none' } }`.
- A toast needs a constant `id`: without it, by morning there will be one toast on screen for every overnight rollout.
- `isSaving` is for writes the package does not see: your own `XMLHttpRequest`, a client that captured `fetch` when it was created, a pause between the steps
  of an operation longer than half a second. It is consulted on the button, before a navigation and after an error.
- `canReload` is for everything else that must not be lost without asking: an unsaved draft, open work. It is not consulted on the button.
- A `beforeunload` that lives for the whole app, not on a page, will prompt the person on such a navigation too. While it exists, `canReload` should
  answer `false`.
- A project with `experimental.checkOutdatedBuildInterval: false` gets no full load on navigation until it provides `isSaving` or `canReload`.
- `/api/**` responses hint at a new build earlier than polling does, but only through `$fetch` and a `fetch` taken at the moment of the call. To a client that
  captures `fetch` when it is created (`openapi-fetch`), pass `fetch: (request) => globalThis.fetch(request)`.
- Without `sessionStorage` (in-app browsers) the tab does not reload itself after an error: "once per build" cannot be enforced there.
- In dev and on the server all of this is silent. `stack.version: false` turns the whole feature off: Nuxt's polling remains, and the project decides what to do with
  a new build.

## Unknown `/api/**`

It answers with a JSON 404 with `data.code: 'ROUTE_NOT_FOUND'` for any method, instead of the app page with status 200; a wrong method on an existing path is also a 404.
The project's own catch-all without a method (`server/api/[...].ts`, `[...path].ts`) takes precedence, and the package's one is then not installed; `/api/auth/**`, the Sentry tunnel,
icons and sockets stay where they are.

- Your own wording for this failure: `codes: { ROUTE_NOT_FOUND: '…' }` of the error dictionary.
- An address that probes or an external service poll must be a real endpoint: before, the page answered it with "success".
- `OPTIONS` on a path without its own `OPTIONS` endpoint is also a 404: CORS set by headers alone will not pass preflight. Put `cors: true` in
  `routeRules` or add an `OPTIONS` endpoint.
- An app page with the address `/api` will not open.
- To turn it off: `stack.unknownApi: false`.
