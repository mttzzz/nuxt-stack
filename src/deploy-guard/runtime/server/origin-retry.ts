import { type RendererPlugin, useRuntimeConfig } from 'nuxt/server'

import { RETRY_MARKER_IN_SEARCH } from '../../retry-marker.ts'

/* Автоповтор — другим путём. У части клиентов не работает дорога до CDN (корпоративный прокси, оператор), а до самого приложения
   работает, и повтор с теми же адресами падал бы вечно. Поэтому документ с маркером `sdg-retry` ссылается на ассеты своего origin.

   Правится готовый HTML: адреса ассетов рендерер берёт из общего конфига, а адрес entry для import map ещё и кеширует — штатного
   `cdnURL` на один запрос у Nuxt нет. Чанки браузер дальше сам грузит оттуда же, откуда entry. */
export default (({ hooks }) => {
  const { baseURL, buildAssetsDir, cdnURL } = useRuntimeConfig().app
  if (!cdnURL) {
    return
  }
  const fromCdn = cdnURL.replace(/\/$/, '') + buildAssetsDir
  const fromOrigin = baseURL.replace(/\/$/, '') + buildAssetsDir

  hooks.hook('render:document', (document, { event }) => {
    if (!RETRY_MARKER_IN_SEARCH.test(event.url.search)) {
      return
    }
    document.html = document.html
      .replaceAll(fromCdn, () => fromOrigin)
      /* `app.cdnURL` в конфиге клиента: по нему `buildAssetsURL()` ищет манифест сборки. */
      .replaceAll(`,cdnURL:"${cdnURL}"`, ',cdnURL:""')
  })
}) satisfies RendererPlugin
