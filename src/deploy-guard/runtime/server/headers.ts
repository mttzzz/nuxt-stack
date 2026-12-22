import { definePlugin } from 'nitro'
import type { H3Event } from 'nitro/h3'
import { getRequestHeader, getRequestURL, useRuntimeConfig } from 'nuxt/server'

/* Заголовки каждого ответа: сборка, которая его дала, и `Cache-Control`, если своего нет.

   `Cache-Control` — не через `routeRules`: Nitro 3 применяет их ПОСЛЕ ручки, и правило для `/api/**` затёрло бы её собственный заголовок
   (файлы, метрики). Правила и ручки проекта главнее; исключение — навигация браузера. */
export default definePlugin((nitroApp) => {
  const { app, deployGuard } = useRuntimeConfig()

  nitroApp.hooks.hook('request', (event) => {
    /* Через `event.res`, а не готовый ответ: так h3 пересобирает `Response` ручки, и заголовки, неизменяемые у `Response.redirect()` и
       `fetch()`, ниже можно дописать. */
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- хук описан урезанным `HTTPEvent`, приходит `H3Event` */
    const { res } = event as H3Event
    res.headers.set('x-app-build-id', app.buildId)
    res.errHeaders.set('x-app-build-id', app.buildId)
  })

  nitroApp.hooks.hook('response', ({ status, headers }, event) => {
    if (getRequestHeader(event, 'accept')?.includes('text/html')) {
      /* Safari держит HTML без явного запрета в кеше, а он ссылается на чанки прошлой сборки. */
      headers.set('cache-control', 'no-cache, no-store, must-revalidate')
      return
    }
    /* Ошибку не кешируем: `immutable` на 404 чанка закрепил бы его отсутствие на год. */
    if (status >= 400 || headers.has('cache-control')) {
      return
    }
    const { pathname } = getRequestURL(event)
    if (deployGuard.immutablePrefixes.some((prefix) => pathname.startsWith(prefix))) {
      headers.set('cache-control', 'public, max-age=31536000, immutable')
    } else {
      headers.set('cache-control', pathname.startsWith('/api/') ? 'no-store' : 'no-cache, must-revalidate')
    }
  })
})
