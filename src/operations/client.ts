/* КЛЮЧ ОПЕРАЦИИ В БРАУЗЕРЕ: один на действие человека, а не на `fetch`. Переотправка самим браузером, повтор после обрыва и двойной
   щелчок доходят до сервера с одним ключом, и тот не выполняет работу дважды (`./index.ts`). */

import { readonly, shallowRef } from 'vue'

import { KEY_HEADER, OUTCOME_HEADER } from './headers.ts'

export interface OperationOptions {
  /** По умолчанию POST. */
  method?: string
  query?: Record<string, unknown>
  body?: unknown
  /** К ним добавляется ключ операции. */
  headers?: HeadersInit
  signal?: AbortSignal
  timeout?: number
}

/** Что получает транспорт: метод проставлен, ключ операции — среди заголовков. */
export interface OperationRequestOptions extends OperationOptions {
  method: string
  headers: Record<string, string>
}

/** Свой транспорт вместо `$fetch`: загрузка с прогрессом, свой клиент API. При сбое бросает ошибку с ответом (`error.response`). */
export type OperationRequest<T> = (url: string, options: OperationRequestOptions) => Promise<T>

interface UnsettledKey {
  key: string
  /** Когда сорвалась последняя попытка; `Infinity` — ещё идёт, а большая загрузка идёт и дольше срока ключа. */
  at: number
}

/* Ключи действий, чей исход вкладке неизвестен: от отправки до удачи или отказа, помеченного исходом. Они на всю вкладку — форму
   закрыли, открыли снова и отправили то же. */
const tabKeys = new Map<string, UnsettledKey>()
/* Столько незакрытых действий у одного человека не набирается: сверх этого забывается самое давнее. */
const MAX_KEYS = 100
/* Сервер помнит исход сутки, а вкладка ключ — недолго: повтор браузера приходит за секунды, повтор человека — за минуты. Такое же
   действие через час — уже новое («ок» в чат), и прежний ответ выдал бы невыполненное за сделанное. */
const KEY_LIFE_MS = 10 * 60_000

/* Содержимое того, что по нему можно сравнить: значения JSON, `FormData`, `URLSearchParams`, файлы. `undefined` — нельзя: буфер,
   поток, `Map`, `Set`, `Blob` и чужой класс в JSON пусты или неотличимы, и два разных тела сошлись бы в одно действие. Файл со временем
   правки позже открытия страницы — тоже: его мог собрать код (так кладётся в `FormData` любой кусок файла), и части одного файла этим
   временем не различить. */
function contentOf(value: unknown): string | undefined {
  let readable = true
  const content = JSON.stringify([value], (_, item: unknown) => {
    if (item instanceof File) {
      readable &&= item.lastModified < performance.timeOrigin
      return [item.name, item.size, item.type, item.lastModified]
    }
    if (item instanceof FormData || item instanceof URLSearchParams) return [...item]
    const prototype: unknown =
      typeof item === 'object' && item !== null && !Array.isArray(item) ? Object.getPrototypeOf(item) : null
    const isPlain = prototype === null || prototype === Object.prototype
    if (isPlain && typeof item !== 'bigint' && typeof item !== 'function' && typeof item !== 'symbol') return item
    readable = false
    return null
  })
  return readable ? content : undefined
}

/* Что не сравнить по содержимому, то же только тем же объектом: двойной щелчок и повтор с ним идут с одним ключом. */
const objects = new WeakMap<object, number>()
let lastObject = 0

/* Действие — это метод, адрес с query и тело. Заголовки в него не входят: новый токен не делает повтор другим действием. */
function identityOf(url: string, method: string, { query, body }: OperationOptions): string {
  const [ofQuery, ofBody] = [query, body].map((value: unknown) => {
    const content = contentOf(value)
    if (content !== undefined) return content
    const object: object = Object(value)
    let number = objects.get(object)
    if (number === undefined) objects.set(object, (number = ++lastObject))
    return { object: number }
  })
  return JSON.stringify([method, url, ofQuery, ofBody])
}

/* Сервер пометил отказ исходом этого ключа (`./index.ts`). Всё прочее — обрыв, шлюз, 503 сессии, лимит, сбой базы — ключ оставляет:
   повтор с прежним ничего не выполнит дважды, а изменённое тело и так берёт новый. Заголовок виден у ответа в `FetchError`. */
function isOutcome(error: unknown): boolean {
  const response = typeof error === 'object' && error !== null && 'response' in error ? error.response : undefined
  return response instanceof Response && response.headers.has(OUTCOME_HEADER)
}

/**
 * Запись, которую нельзя выполнить дважды:
 *
 *     const { run, isRunning } = useOperation()
 *     const order = await run<Order>('/api/orders', { body: input })
 *     await run(`/api/orders/${id}/files`, { body: form }, (url, options) => upload(url, options))
 *
 * Без третьего аргумента запрос идёт через `$fetch` приложения.
 */
export function useOperation() {
  /* На сервере (SSR) модуль общий для всех людей: там ключи — только этого вызова. */
  const keys = import.meta.server ? new Map<string, UnsettledKey>() : tabKeys
  const running = new Map<string, Promise<unknown>>()
  const isRunning = shallowRef(false)

  function remember(id: string, key: string, at: number): void {
    keys.delete(id)
    keys.set(id, { key, at })
    if (keys.size > MAX_KEYS) keys.delete(keys.keys().next().value!)
  }

  async function run<T = unknown>(
    url: string,
    options: OperationOptions = {},
    request?: OperationRequest<T>,
  ): Promise<T> {
    const method = (options.method ?? 'POST').toUpperCase()
    const id = identityOf(url, method, options)
    const joined = running.get(id)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- тип ответа у одного действия один */
    if (joined) return joined as Promise<T>

    const known = keys.get(id)
    /* Не `randomUUID`: на `http` его нет. */
    const key =
      known !== undefined && Date.now() - known.at < KEY_LIFE_MS
        ? known.key
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    /* До отправки: открытая заново форма обязана взять тот же ключ, пока этот запрос ещё идёт. */
    remember(id, key, Number.POSITIVE_INFINITY)
    /* Под действием уже может лежать ключ новее: чужой не забываем. */
    const forget = () => {
      if (keys.get(id)?.key === key) keys.delete(id)
    }
    /* Nuxt кладёт свой `$fetch` в `globalThis`; автоимпорта и его типа у пакета нет. */
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- тип ответа называет вызывающий, как у `$fetch<T>` */
    const send = request ?? (Reflect.get(globalThis, '$fetch') as OperationRequest<T>)
    const headers = { ...Object.fromEntries(new Headers(options.headers)), [KEY_HEADER]: key }
    const attempt = (async () => send(url, { ...options, method, headers }))()
      .then(
        (result) => {
          forget()
          return result
        },
        (error: unknown) => {
          /* Другой экземпляр мог успеть закрыть этот ключ своей удачей: незнание возвращаем. */
          if (isOutcome(error)) forget()
          else remember(id, key, Date.now())
          throw error
        },
      )
      .finally(() => {
        running.delete(id)
        isRunning.value = running.size > 0
      })
    running.set(id, attempt)
    isRunning.value = true
    return attempt
  }

  return { run, isRunning: readonly(isRunning) }
}
