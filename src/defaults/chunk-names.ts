/* ИМЕНА ЧАНКОВ. Браузер держит чанк год, поэтому выкатка переименовывает только изменившееся, а у прежнего имени прежнее и содержимое. */

import { addVitePlugin } from '@nuxt/kit'

/** Плагин, а не `vite.build`: в настройках, которые он видит, уже стоит своё значение проекта. */
export function setupChunkNames(): void {
  addVitePlugin(
    {
      name: 'nuxt-stack:chunk-names',
      /* Экспорт с коротким именем (`t`, `n`, `r`) при правке одной страницы сдвигается у всех, кто берёт из того же файла, и вкладка после
         выкатки качает почти всё заново. */
      outputOptions: (options) => ({ ...options, minifyInternalExports: options.minifyInternalExports ?? false }),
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
