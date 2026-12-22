import { browserSessionIntegration, captureConsoleIntegration, type init, vueIntegration } from '@sentry/vue'

import { DATA_COLLECTION } from './data-collection.ts'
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
      /* Сессия на каждый переход, а не на загрузку страницы. */
      browserSessionIntegration({ lifecycle: 'route' }),
    ],
    beforeSend: (event) => (isForeignCode(event, documentUrls()) ? null : withReadableTitle(event)),
  }
}
