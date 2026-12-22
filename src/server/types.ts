export interface WebSocketOptions {
  /** Единственный путь апгрейда, вместе с `app.baseURL`. Сравнение точное: на любом другом — 404, иначе сокет жил бы без хуков
   *  приложения. */
  path: `/${string}`
  /** Кадр клиента. На большем Bun рвёт соединение до того, как соберёт кадр в памяти; без лимита — 16 МиБ. */
  maxFrameBytes: number
  /** Исходящий буфер соединения. Кто не читает свой сокет, того закрывают: разрыв клиент восстановит, пропущенный кадр — нет. */
  backpressureLimitBytes: number
  /** Сколько сокет живёт без единого кадра; 120 по умолчанию. */
  idleTimeoutSeconds?: number
}

export interface HeadersOptions {
  /** Кому можно показывать приложение во фрейме (`frame-ancestors`). По умолчанию `["'self'"]`; Mini App добавляет адрес своего клиента,
   *  встраиваемая никуда — `["'none'"]`. */
  frameAncestors?: readonly string[]
}

export interface ServerOptions {
  /** Сколько Bun держит соединение, по которому не движется ни байт, — и простаивающее, и запрос, ждущий ответа приложения.
   *  По умолчанию 255 — потолок Bun; его собственные 10 секунд рвут долгий запрос молча. */
  idleTimeoutSeconds?: number
  /** Веб-сокет приложения (`defineWebSocketHandler`). По умолчанию выключен: `crossws` тогда не нужен и в сборку не попадает. */
  websocket?: false | WebSocketOptions
}
