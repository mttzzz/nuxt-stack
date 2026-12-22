import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'
import { useRuntimeConfig } from 'nuxt/server'

import { BUILD_HEADER } from '../../watch.ts'

/* Сборка, давшая ответ: по ней вкладка сверяет поды перед перезагрузкой. Отдельно от guard: проверка сборки работает и без него. */
export default definePlugin((nitroApp) => {
  const { app } = useRuntimeConfig()
  nitroApp.hooks.hook('request', (event) => {
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- хук описан урезанным `HTTPEvent`, приходит `H3Event` */
    const { res } = event as H3Event
    res.headers.set(BUILD_HEADER, app.buildId)
    res.errHeaders.set(BUILD_HEADER, app.buildId)
  })
})
