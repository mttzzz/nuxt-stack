import { addRendererPlugin, createResolver, defineNuxtModule } from '@nuxt/kit'

/* A third-party module that comes after the package and inserts its own script. */
export default defineNuxtModule({
  meta: { name: 'foreign' },
  setup() {
    addRendererPlugin(createResolver(import.meta.url).resolve('../server/foreign-renderer.ts'))
  },
})
