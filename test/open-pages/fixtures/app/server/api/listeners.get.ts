import { defineHandler } from 'nitro/h3'

/* What the drawn pages have subscribed to and not let go; `app.vue` says how to count it. */
export default defineHandler(() => (Reflect.get(globalThis, 'fixtureListeners') as () => object)())
