import {
  browserSessionIntegration,
  captureConsoleIntegration,
  type init,
  makeFetchTransport,
  vueIntegration,
} from '@sentry/vue'

import { cleanBrowserEvent } from '../../privacy.ts'
import { DATA_COLLECTION } from './data-collection.ts'
import { withReadableTitle } from './readable-title.ts'
import { isUnwanted } from './unwanted.ts'

type ClientOptions = NonNullable<Parameters<typeof init>[0]>

/* Опции браузерного `Sentry.init`. Трассировки и replay нет: их код не попадает в сборку. */
export function buildClientSentryOptions({
  documentUrls,
  isMarked,
  nativeFetch,
  ...identity
}: Pick<ClientOptions, 'app' | 'dsn' | 'release' | 'tunnel' | 'ignoreErrors'> & {
  documentUrls: () => ReadonlySet<string>
  /** Отметка Release Health от этой страницы уже ушла. */
  isMarked: boolean
  nativeFetch: typeof fetch
}): ClientOptions {
  /* Ответ никому не нужен, но дочитать его надо: недочитанный с `no-store` Chromium считает запросом в пути, а всем таким с `keepalive` отведено
     64 КБ на страницу, и следующие события он отклонял бы. */
  async function send(...request: Parameters<typeof fetch>): Promise<Response> {
    const response = await nativeFetch(...request)
    await response.arrayBuffer()
    return response
  }
  return {
    ...identity,
    transport: (options) => makeFetchTransport(options, Object.assign(send, nativeFetch)),
    dataCollection: DATA_COLLECTION,
    attachStacktrace: true,
    normalizeDepth: 8,
    maxValueLength: 2000,
    /* Хост запроса — только в событие. По умолчанию SDK дописывает его в текст самой ошибки, и код, который узнаёт сетевой обрыв по
       нативному «Failed to fetch», перестаёт его узнавать. */
    enhanceFetchErrorMessages: 'report-only',
    integrations: [
      vueIntegration({ app: identity.app, attachErrorHandler: false }),
      captureConsoleIntegration({ levels: ['warn', 'error'] }),
      /* Off: it wraps timers and event handlers. A handler set before the SDK arrived and set again after would be another one for the browser and run
         twice; a foreign script's timer would get a frame of our bundle and pass for our code. The SDK sees what they throw anyway, as a window event.
         An empty integration of the same name replaces the default one. */
      { name: 'BrowserApiErrors' },
      /* Отметка для Release Health — одна на загрузку страницы. С `route` она уходила бы на каждую смену адреса, в том числе на букву в
         поиске, и занимала бы заметную долю запросов к серверу. */
      isMarked ? { name: 'BrowserSession' } : browserSessionIntegration({ lifecycle: 'page' }),
    ],
    beforeSend: (event, { originalException }) =>
      isUnwanted(event, originalException, documentUrls()) ? null : cleanBrowserEvent(withReadableTitle(event)),
  }
}
