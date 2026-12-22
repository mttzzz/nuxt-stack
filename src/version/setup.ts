import { addNitroPlugin, addPlugin, addTemplate, createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

/** Свой опрос новой сборки вместо опроса Nuxt, полная загрузка на следующем переходе и `useNewVersion`. */
export function setupVersion(nuxt: Nuxt): void {
  const { experimental } = nuxt.options
  if (!nuxt.options.dev && !experimental.appManifest) {
    throw new Error(
      '[nuxt-stack] опросу новой сборки нужен `experimental.appManifest`: включите его или задайте `stack.version: false`',
    )
  }
  const resolver = createResolver(import.meta.url)
  /* Где проект выключил опрос Nuxt, перезагрузку на переходе включит только `canReload`: иначе само обновление пакета стёрло бы
     черновики, живущие в памяти вкладки. */
  const navigationReload = experimental.checkOutdatedBuildInterval !== false
  /* Опрос Nuxt умирает на первом сбое сети и не сверяет поды. */
  experimental.checkOutdatedBuildInterval = false

  addNitroPlugin({ nitro3: resolver.resolve('./runtime/server/build-header.ts') })
  /* В dev сборок нет. */
  if (nuxt.options.dev) return

  const { dst } = addTemplate({
    filename: 'nuxt-stack/version-config.mjs',
    write: true,
    /* Плагин `chunk-reload` самой Nuxt (он есть без guard) перезагрузил бы по этому хуку на любом переходе, мимо `canReload`. Читаем
       здесь: к этому времени отработали все модули. */
    getContents: () =>
      `export const navigationReload = ${String(navigationReload)}\nexport const emitManifestUpdate = ${String(!String(experimental.emitRouteChunkError).startsWith('automatic'))}\n`,
  })
  nuxt.options.alias['#nuxt-stack/version/config'] = dst
  addPlugin({ src: resolver.resolve('./runtime/plugin.client.ts'), mode: 'client' })
}
