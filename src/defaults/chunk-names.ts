/* ИМЕНА ЧАНКОВ. Браузер держит чанк год, поэтому выкатка переименовывает только изменившееся, а у прежнего имени прежнее и содержимое. */

import { addVitePlugin } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

/* Метка, на месте которой Vite потом пишет список предзагрузки. */
const PRELOAD_MARK = /(?<=__VITE_PRELOAD__)[\da-f]{32}/gu

/* При изолированной установке в пути пакета стоит его версия, а Vue и Vite подмешивают путь модуля в код до того, как файл получит имя: каждое
   обновление пакета переименовывало бы входной файл и страницу входа, в которых не изменилось ни строки. */
export function setupChunkNames({ options: { vite } }: Nuxt): void {
  /* Номер стилей `scoped`. */
  vite.vue = {
    ...vite.vue,
    features: {
      componentIdGenerator: (path, source, isProduction, getHash) =>
        getHash(path.replace(/^.*node_modules\//u, '') + (isProduction ? source : '')),
      ...vite.vue?.features,
    },
  }
  /* Плагин, а не `vite.build`: в настройках, которые он видит, уже стоит своё значение проекта. */
  addVitePlugin(
    {
      name: 'nuxt-stack:chunk-names',
      /* Экспорт с коротким именем (`t`, `n`, `r`) при правке одной страницы сдвигается у всех, кто берёт из того же файла, и вкладка после
         выкатки качает почти всё заново. */
      outputOptions: (options) => ({ ...options, minifyInternalExports: options.minifyInternalExports ?? false }),
      /* Хеш пути в метке — на номер её места в файле. Одинаковыми метки делать нельзя: импорты из двух веток условия минификатор склеил бы, и
         одна осталась бы без своих стилей. Длина прежняя, поэтому карта исходников верна. */
      renderChunk(code) {
        let place = 0
        const numbered = code.replaceAll(PRELOAD_MARK, () => (place++).toString(16).padStart(32, '0'))
        return place === 0 ? null : { code: numbered, map: null }
      },
      generateBundle: {
        order: 'pre',
        /* Список предзагрузки Vite дописывает после хешей, обходя импорты. Имя входного файла Nuxt прячет за `#entry`, в хеш чанка оно не
           входит, — и от правки общих стилей у чанка менялось бы содержимое при прежнем имени. Всё, что тянет вход, к этому времени уже
           загружено, поэтому обход туда не пускаем. */
        handler(_options, bundle) {
          const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
          const entry = chunks.find((chunk) => chunk.isEntry && chunk.name === 'entry')?.fileName
          for (const chunk of chunks) {
            if (!chunk.isEntry) chunk.imports = chunk.imports.filter((name) => name !== entry)
          }
        },
      },
    },
    { server: false, dev: false },
  )
}
