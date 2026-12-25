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
  /* Другая сессия — другой адрес: новый подключается сразу. */
  query: () => ({ session: session.value.data?.session.id ?? '' }),
  onMessage: (data) => apply(JSON.parse(data)),
  /* И сессию: в соседнем окне «вернулись из входа как», и это окно подключилось уже с новой cookie, без `onRefused`. */
  onReconnect: () => {
    void session.value.refetch()
    void queryClient.invalidateQueries()
  },
  onRefused: () => session.value.refetch(),
})

// где что-то поменялось и где сессию отозвали — оба только на этом поде; подов несколько — мост ниже
live.send('all', JSON.stringify({ type: 'data', model: 'Order' }))
live.close(`session:${sessionId}`, { code: 4000 })
```

- `authorize` получает `{ request, user, session }`, отвечает каналами и своими данными сокета или `false`. Вкладка «войти как» сидит в
  канале чужого человека, поэтому без канала сессии её не достать.
- Отказ приходит HTTP-ответом до 101: 503 — сессию не прочитали или под полон, 401 — гость, 403 — нет права или чужой `Origin`, 429 —
  много соединений у человека. Браузер статус не видит, поэтому клиент зовёт `onRefused`, и цикл идёт, пока `enabled` истинно.
  `onRefused` бывает и при выключенном сервере: выходить по нему нельзя, только перечитать сессию.
- `Origin` сверяется только по хосту с `Host`: TLS кончается на шлюзе. Без `Origin` решает сессия.
- **Отозванную сессию закрывайте кодом 4000**, не 4401: на 4401 клиент сразу перечитывает сессию со старой cookie, и ответ, удаляющий её,
  может прийти позже ответа, поставившего новую (вход, смена пароля, «вернуться из входа как»), — человека выбросит. На 4000 клиент
  возвращается через 0,5–1 с с той cookie, что есть к этому времени, и решает апгрейд.
- Коды 4401 и 4403 — «не спеши»: клиент зовёт `onRefused` и по прежнему адресу стучится раз в 30–60 с, пока `enabled` истинно, — так вкладка
  узнает о выходе, даже если перечитывание не дошло. Любой другой код — переподключение с обычными паузами. Запрещает сокет не код, а
  `authorize`.
- В `query` — то, что меняется вместе с сессией: после «вернуться из входа как» и смены пароля с `revokeOtherSessions` у вкладки уже другая
  сессия, и новый адрес подключается сразу.
- `send` берёт готовую строку. `send` и `close` самого сокета действуют только на свой процесс. Подов несколько — берите мост
  `/live/redis` (нужен `ioredis`); без него отозванная сессия на соседнем поде остаётся подключённой:

  ```ts
  // server/utils/live-pods.ts
  import { createLiveBridge } from '@mttzzz/nuxt-stack/live/redis'

  import { live } from './live.ts'

  export const pods = createLiveBridge(live, { redis: { host, port, db }, topic: 'my-app:live' })

  // везде вместо `live.send` и `live.close`
  await pods.send('all', JSON.stringify({ type: 'data', model: 'Order' }))
  await pods.close(`session:${sessionId}`, { code: 4000 })
  ```

  - Свои сокеты получают кадр и закрываются сразу, соседние — через Redis Pub/Sub. Вызов не бросает: не ушедшее пишется в лог, а когда
    соединение вернётся, соседние поды закроют все свои сокеты.
  - Pub/Sub ничего не хранит. Поэтому после каждой подписки (старт пода, смена мастера, молча умершее соединение — его находит пинг раз в
    30 с) под закрывает все свои сокеты кодом 4000: они проходят проверку заново, а `onReconnect` перечитывает экран. Без `onReconnect`
    пропущенное так и останется пропущенным.
  - `where` через Redis не передать: называйте сокеты каналом, например `session:<id>`.
  - `redis` — настройки `ioredis`, как у `createRedisClient`; клиентов моста закрывает ваш шаг `closeRedisClients`. `topic` — свой у каждого
    приложения, номер базы пакет дописывает сам.
  - Порядок кадров с разных подов не обещан. Версий и моделей проекта мост не несёт: нужны они — мост ваш.

- **Cookie-кеш Better Auth** (`session.cookieCache`): апгрейд по кешу пускает и отозванную сессию, а открытый сокет её больше не
  перечитывает. С включённым кешем `authorize` обязан проверить строку сессии в базе (и права, от которых зависят каналы, — тоже из базы):

  ```ts
  authorize: async ({ user, session }) => {
    const [row] = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, session.id))
    return row !== undefined && { channels: ['all', `user:${user.id}`, `session:${session.id}`] }
  }
  ```

- Пока `onOpen` не закончил, кадры `send` этому сокету ждут (64, дальше идут сразу), а `peer.send` уходит мимо очереди: так первый кадр
  остаётся первым. `onOpen` упал — очередь всё равно уходит.
- `onMessage(peer, text)` получает и `ping` — после того как пакет ответил `pong`. Кадры чаще 10 разом и одного в секунду сверх
  отбрасываются.
- Пределы: 500 соединений на процесс и 20 на человека, `limits: { pod, user }`. Место занято с начала апгрейда, и волна переподключений
  не доходит до базы.
- **Первое, что пришло от сервера, — точка отсчёта, а не новость.** Шина, которая на первой сверке версий помечает всё «на всякий случай»,
  заставит каждую страницу прочитать данные дважды: пометка посреди первой загрузки вызывает перечитывание.
- Кадр, который несёт саму строку (`setQueryData`) или помечает запрос с `refetchType: 'none'`, посреди первой загрузки теряется: её ответ собран
  до правки. Повторите чтение: `invalidateQueries({ queryKey, fetchStatus: 'fetching' }, { cancelRefetch: false })`. Обычную пометку пакет
  повторяет сам.
- `onReconnect` — кадры за перерыв потеряны, перечитайте. Зовётся раньше первого кадра нового соединения; молчит, только если
  удалась самая первая попытка.
- Пинг раз в 30 с, ответ ждут 10 с (ответом считается любой кадр). Пауза между попытками — от 1 до 30 с с разбросом, растёт заново только
  после соединения, прожившего 30 с.
- `path` — тот же, что в `stack.server.websocket`, по умолчанию `/api/ws`; с `app.baseURL` задайте его с префиксом. Параметры адреса —
  `query`: изменились — новое соединение. Сокет закрывается вместе с компонентом, вызвавшим composable.
- В тестах Playwright безголовый Chromium не шлёт `freeze` и `resume`: шлите события сами. Back/forward cache есть только с
  `channel: 'chromium'` и без `--disable-back-forward-cache`. О закрытии сокета страницы, с которой ушли, Playwright не сообщает.
