import { browserSessionIntegration, captureConsoleIntegration, type init, vueIntegration } from '@sentry/vue'

import { cleanBrowserEvent } from '../../privacy.ts'
import { DATA_COLLECTION } from './data-collection.ts'
import { isExpectedRefusal } from './expected-refusal.ts'
import { isForeignCode } from './foreign-code.ts'
import { withReadableTitle } from './readable-title.ts'

type ClientOptions = NonNullable<Parameters<typeof init>[0]>

/* Опции браузерного `Sentry.init`. Трассировки и replay нет: их код не попадает в сборку. */
export function buildClientSentryOptions({
  documentUrls,
  ...identity
}: Pick<ClientOptions, 'app' | 'dsn' | 'release' | 'tunnel' | 'ignoreErrors'> & {
  documentUrls: () => ReadonlySet<string>
}): ClientOptions {
  return {
    ...identity,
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
      /* Отметка для Release Health — одна на загрузку страницы. С `route` она уходила бы на каждую смену адреса, в том числе на букву в
         поиске, и занимала бы заметную долю запросов к серверу. */
      browserSessionIntegration({ lifecycle: 'page' }),
    ],
    beforeSend: (event, { originalException }) => {
      /* Метка `source` — у событий логгера: о такой ошибке код сообщил намеренно, и решать за него нельзя. */
      const isExpected = event.tags?.source === undefined && isExpectedRefusal(originalException)
      return isExpected || isForeignCode(event, documentUrls()) ? null : cleanBrowserEvent(withReadableTitle(event))
    },
  }
}
