/* ВХОД ПРОД-СБОРКИ ДЛЯ BUN вместо входа пресета `bun` из Nitro: тот же `serve` из srvx поверх приложения Nitro. Правка апстрима сюда
   сама не попадёт — за ней следит отпечаток в `upstream.ts`. Отличия от апстрима:
     - хост всегда 0.0.0.0: из окружения Nitro взял бы `HOST`, и `localhost` там оторвал бы пробу пода от порта;
     - простой соединения — из настройки (пресет её не даёт, а умолчание Bun рвёт запрос через 10 секунд);
     - обработчик сигналов srvx выключен: выключением владеет `shutdown.ts` (плагин проекта, а без него — выключение по
       умолчанию), и двое закрыли бы сервер раньше дренажа. Поэтому хуки `close` Nitro в проде не зовутся;
     - запросы в работе считаются: выключение ждёт их, не останавливая сервер;
     - у сокетов есть лимиты и единственный путь (`websocket.ts`);
     - настройки из `server/server.ts` не читаются: они в `stack.server`. */
import '#nitro/virtual/polyfills'
import { useNitroApp, useNitroHooks } from 'nitro/app'
import { serve } from 'srvx/bun'

import { idleTimeoutSeconds, sockets, startScheduleRunner } from '#nuxt-stack/server'

import { countUnsentResponses, trackBackgroundWork, trackRequest } from './requests.ts'
import { installDefaultShutdown } from './shutdown.ts'

const nitroApp = useNitroApp()

const server = serve({
  port: Number.parseInt(process.env.NITRO_PORT || process.env.PORT || '3000', 10),
  hostname: '0.0.0.0',
  silent: true,
  gracefulShutdown: false,
  bun: { idleTimeout: idleTimeoutSeconds, ...(sockets === undefined ? {} : { websocket: sockets.handler }) },
  fetch(request) {
    if (sockets !== undefined && request.headers.get('upgrade') === 'websocket') return sockets.upgrade(request)
    return trackRequest(() => nitroApp.fetch(request))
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

/* Как у апстрима: необработанная ошибка идёт в лог и в хук `error` Nitro (оттуда её берёт Sentry), процесс живёт. */
for (const type of ['unhandledRejection', 'uncaughtException'] as const) {
  process.on(type, (reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    process.stderr.write(`[${type}] ${error.stack ?? error.message}\n`)
    nitroApp.captureError?.(error, { tags: [type] })
  })
}
