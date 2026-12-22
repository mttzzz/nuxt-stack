/* КЛЮЧ ОПЕРАЦИИ В БРАУЗЕРЕ: один на действие человека, а не на `fetch`. Переотправка самим браузером, повтор после обрыва и двойной
   щелчок доходят до сервера с одним ключом, и тот не выполняет работу дважды (`./index.ts`). */

import { readonly, shallowRef } from 'vue'

import { describeFailure } from '../errors/index.ts'
import { KEY_HEADER, SAME_KEY_HEADER } from './headers.ts'

export type OperationHeaders = Record<typeof KEY_HEADER, string>

/* Действия сравниваются по JSON. Файлы и `FormData` в нём пустые, поэтому раскрываются: файл — именем, размером, типом и временем
   правки. */
function identityOf(input: unknown): string {
  return JSON.stringify(input, (_, value: unknown) => {
    if (value instanceof File) return [value.name, value.size, value.type, value.lastModified]
    if (value instanceof Blob) return [value.size, value.type]
    if (value instanceof FormData || value instanceof URLSearchParams) return [...value]
    return value
  })
}

/* Наш сервер ответил, и исход окончателен. Без ответа, с заглушкой шлюза, с «ещё выполняется» и со сбоем, после которого сервер
   просит тот же ключ, — нет. Заголовок виден у ответа в `FetchError`; свой клиент, который ответ не отдаёт, берёт новый ключ. */
function isSettled(error: unknown): boolean {
  const response = typeof error === 'object' && error !== null && 'response' in error ? error.response : undefined
  if (response instanceof Response && response.headers.has(SAME_KEY_HEADER)) return false
  const { status, code, data } = describeFailure(error)
  if (status === undefined || code === 'OPERATION_RUNNING') return false
  if (status < 502 || status > 504) return true
  return typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string'
}

/**
 * Запись, которую нельзя выполнить дважды:
 *
 *     const { run, isRunning } = useOperation()
 *     await run(input, (headers) => $fetch('/api/orders', { method: 'POST', headers, body: input }))
 *
 * `input` — всё, что отличает одно действие от другого.
 */
export function useOperation() {
  /* Ключи действий с неизвестным исходом. */
  const unsettled = new Map<string, string>()
  const running = new Map<string, Promise<unknown>>()
  const isRunning = shallowRef(false)

  async function run<T>(input: unknown, send: (headers: OperationHeaders) => Promise<T>): Promise<T> {
    const id = identityOf(input)
    const joined = running.get(id)
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- тип ответа у одного действия один */
    if (joined) return joined as Promise<T>

    /* Не `randomUUID`: на `http` его нет. */
    const key =
      unsettled.get(id) ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const attempt = (async () => send({ [KEY_HEADER]: key }))()
      .then(
        (result) => {
          unsettled.delete(id)
          return result
        },
        (error: unknown) => {
          if (isSettled(error)) unsettled.delete(id)
          else unsettled.set(id, key)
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
