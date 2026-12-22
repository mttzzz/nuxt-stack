# Живое соединение

Веб-сокет, который сервер пускает только вошедших на их каналы, а браузер держит открытым сам: пинг, переподключение, заморозка вкладки,
возврат «Назад». Нужны `crossws`, `stack.server.websocket` и плагин сессии (`defineSessionPlugin`).

```ts
// nuxt.config.ts
stack: { server: { websocket: { path: '/api/ws', maxFrameBytes: 1024, backpressureLimitBytes: 262_144 } } }

// server/utils/live.ts — отсюда `send` и `close` берут и ручки, и задачи
import { defineLiveSocket } from '@mttzzz/nuxt-stack/live'

export const live = defineLiveSocket({
  authorize: ({ user, session }) => ({
    channels: ['all', `user:${user.id}`, `session:${session.id}`],
  }),
  onOpen: (peer) => peer.send(JSON.stringify({ type: 'hello' })),
})

// server/api/ws.ts
import { live } from '../utils/live.ts'

export default live.handler

// app/app.vue
import { useLiveSocket } from '@mttzzz/nuxt-stack/live/client'

const session = authClient.useSession()
const queryClient = useQueryClient()

useLiveSocket({
  enabled: () => Boolean(session.value.data),
  onMessage: (data) => apply(JSON.parse(data)),
  onReconnect: () => queryClient.invalidateQueries(),
  onRefused: () => session.value.refetch(),
})

// где что-то поменялось и где сессию отозвали
live.send('all', JSON.stringify({ type: 'data', model: 'Order' }))
live.close(`session:${sessionId}`, { code: 4401 })
```

- `authorize` получает `{ request, user, session }`, отвечает каналами и своими данными сокета или `false`. Вкладка «войти как» сидит в
  канале чужого человека, поэтому без канала сессии её не достать.
- Отказ приходит HTTP-ответом до 101: 503 — сессию не прочитали или под полон, 401 — гость, 403 — нет права или чужой `Origin`, 429 —
  много соединений у человека. Браузер статус не видит, поэтому клиент зовёт `onRefused`, и цикл идёт, пока `enabled` истинно.
  `onRefused` бывает и при выключенном сервере: выходить по нему нельзя, только перечитать сессию.
- `Origin` сверяется только по хосту с `Host`: TLS кончается на шлюзе. Без `Origin` решает сессия.
- Коды 4401 и 4403 — «не возвращайся»: клиент не переподключается и зовёт `onRefused`; любой другой код — переподключается.
- Доставка — своему процессу. Подов несколько — раздавайте кадр через свой Redis и зовите `send` на каждом. `send` берёт готовую строку.
- Пока `onOpen` не закончил, кадры `send` этому сокету ждут (64, дальше идут сразу), а `peer.send` уходит мимо очереди: так первый кадр
  остаётся первым. `onOpen` упал — очередь всё равно уходит.
- `onMessage(peer, text)` получает и `ping` — после того как пакет ответил `pong`. Кадры чаще 10 разом и одного в секунду сверх
  отбрасываются.
- Пределы: 500 соединений на процесс и 20 на человека, `limits: { pod, user }`. Место занято с начала апгрейда, и волна переподключений
  не доходит до базы.
- `onReconnect` — кадры за перерыв потеряны, перечитайте. Зовётся раньше первого кадра нового соединения; на первом удачном открытии молчит.
- Пинг раз в 30 с, ответ ждут 10 с (ответом считается любой кадр). Пауза между попытками — от 1 до 30 с с разбросом, растёт заново только
  после соединения, прожившего 30 с.
- `path` — тот же, что в `stack.server.websocket`, по умолчанию `/api/ws`; с `app.baseURL` задайте его с префиксом. Параметры адреса —
  `query`: изменились — новое соединение. Сокет закрывается вместе с компонентом, вызвавшим composable.
- В тестах Playwright безголовый Chromium не шлёт `freeze` и `resume`: шлите события сами. Back/forward cache есть только с
  `channel: 'chromium'` и без `--disable-back-forward-cache`. О закрытии сокета страницы, с которой ушли, Playwright не сообщает.
