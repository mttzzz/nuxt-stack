import { addRendererPlugin, createResolver, defineNuxtModule } from '@nuxt/kit'

/* Чужой модуль, который стоит после пакета и вставляет свой скрипт. */
export default defineNuxtModule({
  meta: { name: 'foreign' },
  setup() {
    addRendererPlugin(createResolver(import.meta.url).resolve('../server/foreign-renderer.ts'))
  },
})
