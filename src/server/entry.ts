/* ВХОД ПРОД-СБОРКИ ДЛЯ BUN вместо входа пресета `bun` из Nitro: тот же `serve` из srvx поверх приложения Nitro. Правка апстрима сюда
   сама не попадёт — за ней следит отпечаток в `upstream.ts`. Отличия от апстрима:
     - хост всегда 0.0.0.0: из окружения Nitro взял бы `HOST`, и `localhost` там оторвал бы пробу пода от порта;
     - простой соединения — из настройки (пресет её не даёт, а умолчание Bun рвёт запрос через 10 секунд);
     - предел тела запроса держит `body-limit.ts`, а не Bun: тот отказывает без слов;
     - обработчик сигналов srvx выключен: выключением владеет `shutdown.ts` (плагин проекта, а без него — выключение по
       умолчанию), и двое закрыли бы сервер раньше дренажа. Поэтому хуки `close` Nitro в проде не зовутся;
     - запросы в работе считаются: выключение ждёт их, не останавливая сервер;
     - у сокетов есть лимиты и единственный путь (`websocket.ts`);
     - настройки из `server/server.ts` не читаются: они в `stack.server`. */
import '#nitro/virtual/polyfills'
import { useNitroApp, useNitroHooks } from 'nitro/app'
import { serve } from 'srvx/bun'

import { bodyLimitsMb, idleTimeoutSeconds, sockets, startScheduleRunner } from '#nuxt-stack/server'

import { limitBody } from './body-limit.ts'
import { captureProcessErrors } from './process-errors.ts'
import { countUnsentResponses, trackBackgroundWork, trackRequest } from './requests.ts'
import { installDefaultShutdown } from './shutdown.ts'

const nitroApp = useNitroApp()

const server = serve({
  port: Number.parseInt(process.env.NITRO_PORT || process.env.PORT || '3000', 10),
  hostname: '0.0.0.0',
  silent: true,
  gracefulShutdown: false,
  bun: {
    idleTimeout: idleTimeoutSeconds,
    maxRequestBodySize: Number.MAX_SAFE_INTEGER,
    ...(sockets === undefined ? {} : { websocket: sockets.handler }),
  },
  fetch(request) {
    if (sockets !== undefined && request.headers.get('upgrade') === 'websocket') return sockets.upgrade(request)
    const limited = limitBody(request, bodyLimitsMb)
    return limited instanceof Response ? limited : trackRequest(() => nitroApp.fetch(limited))
  },
})
countUnsentResponses(() => server.bun?.server?.pendingRequests ?? 0)
/* `waitUntil` копит у себя srvx, а дождаться его даёт только `close()`, который заодно останавливает слушателя и ждёт закрытия всех сокетов.
   Без слушателя он ждёт одну эту работу. */
trackBackgroundWork(() => {
  if (server.bun !== undefined) delete server.bun.server
  return server.close()
})
installDefaultShutdown(useNitroHooks())

/* Метка в строке готовности: по ней видно, что сборка взяла этот вход, а не вход пресета. */
process.stdout.write(
  `Listening on ${server.url} [nuxt-stack${sockets === undefined ? '' : `, websocket ${sockets.path}`}]\n`,
)

/* Расписания Nitro (`scheduledTasks`) запускает только вход: без этой строки они молча стояли бы. */
startScheduleRunner?.({ waitUntil: server.waitUntil })

captureProcessErrors((error, context) => nitroApp.captureError?.(error, context))
