/* A full load on navigation happens only once the previous page is gone. While it is mounted, its
   `beforeunload` would ask the same question after its leave guard, and "Stay" would no longer save anything:
   the route has already changed. So the router renders a placeholder instead of the new page: the previous one
   unmounts, and the new one neither flashes nor sends its requests — the new document will do that. */
import { type Component, defineComponent, h, onMounted, onUnmounted, shallowRef } from 'vue'

/* What is needed from a route; the package does not declare `vue-router` in its dependencies. */
interface Route {
  matched: readonly { components?: Record<string, unknown> | null | undefined }[]
}

/* Document still here: server not responding, or user cancelled leaving in another `beforeunload` dialog. Then we show the page. */
const STAYED_MS = 5_000

/** Called from `afterEach`: the route has already changed, but nothing has been rendered yet. */
export function holdPage(to: Route, from: Route, leave: () => void): void {
  /* The first level that changed; if none changed (`/users/1` → `/users/2`), the most deeply nested one. */
  const components = to.matched.at(to.matched.findIndex((record, index) => record !== from.matched[index]))?.components
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- router already loaded the lazy page: navigation guards passed */
  const page = components?.default as Component | undefined
  if (components === undefined || components === null || page === undefined) {
    leave()
    return
  }
  components.default = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const stayed = shallowRef(false)
      onMounted(() => {
        /* The timer lets the previous page's `unmounted` go first. */
        setTimeout(() => {
          leave()
          setTimeout(() => {
            stayed.value = true
          }, STAYED_MS)
        })
      })
      onUnmounted(() => {
        components.default = page
      })
      return () => (stayed.value ? h(page, attrs) : null)
    },
  })
}
