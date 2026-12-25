/* ЗАВОДСКИЕ НАСТРОЙКИ. Ставится только то, чего проект не задал; массивы дополняются, а не заменяются. */

import type { ModuleDependencies, Nuxt } from 'nuxt/schema'

import { setupChunkNames } from './chunk-names.ts'

/* Набор файлов самого сканера `@nuxt/icon` плюс `.ts`: имя иконки строкой в конфиге меню или таблицы он не видит, и браузер идёт за ней
   в сеть уже после первого кадра. */
export const FACTORY_ICON_SCAN = { globInclude: ['**/*.{vue,jsx,tsx,md,mdc,mdx,yml,yaml,ts}'] }

export function setupDefaults(nuxt: Nuxt): void {
  const { nitro, experimental } = nuxt.options
  /* Своё значение проекта видно только в слоях: в самих настройках уже стоит умолчание Nuxt. */
  // oxlint-disable-next-line no-underscore-dangle -- другого списка слоёв у Nuxt нет
  const own = nuxt.options._layers.map(({ config }) => config.experimental)
  /* С единственным макетом Nuxt склеивает всё, что тот импортирует, в один файл, и страница без макета качает меню ради общей мелочи. */
  if (own.every((layer) => layer?.layoutChunk === undefined)) experimental.layoutChunk = false
  /* По видимости меню на первой же загрузке качает код всех своих страниц, а логотип над формой входа — код главной. */
  if (own.every((layer) => layer?.defaults?.nuxtLink?.prefetchOn === undefined)) {
    experimental.defaults.nuxtLink.prefetchOn = { interaction: true, visibility: false }
  }
  setupChunkNames()
  /* Не `preset`: тот перебил бы `NITRO_PRESET`, `--preset` и `nitro.config.ts`. */
  nitro.defaultPreset ??= 'bun'
  /* Только подстановка имён: `server/utils` в `#imports` остаётся. */
  if (nitro.imports !== false) nitro.imports = { autoImport: false, ...nitro.imports }
  /* Свой каталог `server/modules` Nitro считает своими модулями и исполняет каждый файл на сборке. */
  nitro.ignore = [...new Set([...(nitro.ignore ?? []), 'modules/**'])]
  /* `bun` даёт рантайм, а не npm. Под Bun Nitro знает это сам, а сборка под Node ругается на каждый его импорт. */
  nitro.builtinModules = [...new Set([...(nitro.builtinModules ?? []), 'bun'])]
  nitro.compressPublicAssets ??= { brotli: true, gzip: true }
  /* Опечатку в имени и удалённый компонент Vue на проде рисует пустым тегом и молчит. Свойства и события сюда не входят: их проверка ругается
     на верный код — обёртки с `$attrs` и обобщённый компонент под `Lazy`. */
  nuxt.hook('prepare:types', ({ tsConfig }) => {
    tsConfig.vueCompilerOptions = {
      checkUnknownComponents: true,
      checkUnknownDirectives: true,
      ...tsConfig.vueCompilerOptions,
    }
  })
}

/**
 * `moduleDependencies` пакета: опции `@nuxt/icon` читает один раз, когда ставится, и модуль, стоящий в `modules` раньше, `setup` уже
 * прошёл. Свой `clientBundle.scan` проекта не трогаем вовсе: массивы из него и отсюда склеились бы.
 */
export function defaultsDependencies(nuxt: Nuxt): ModuleDependencies {
  const icon: unknown = Reflect.get(nuxt.options, 'icon')
  const bundle: unknown = typeof icon === 'object' && icon !== null ? Reflect.get(icon, 'clientBundle') : undefined
  if (typeof bundle === 'object' && bundle !== null && Reflect.get(bundle, 'scan') !== undefined) return {}
  return { '@nuxt/icon': { optional: true, defaults: { clientBundle: { scan: FACTORY_ICON_SCAN } } } }
}
