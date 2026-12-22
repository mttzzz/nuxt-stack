/* Вход страницы теста: `useOperation` собран, как в приложении. `FormData` и `URLSearchParams` проверяются только в браузере: у Bun
   они, в отличие от движков, раскрываются в JSON сами. */

import { type OperationRequestOptions, useOperation } from '../../src/operations/client.ts'

const file = (content: string, name = 'a.txt', lastModified = 1) => new File([content], name, { lastModified })

const form = (...files: File[]) => {
  const data = new FormData()
  data.set('title', 'смета')
  for (const item of files) data.append('files', item)
  return data
}

/* Пары «одно и то же действие» и «другое»: второе отличается от первого ровно одним. */
const pairs: Record<string, [() => unknown, () => unknown]> = {
  'размер файла': [() => form(file('1')), () => form(file('12'))],
  'имя файла': [() => form(file('1')), () => form(file('1', 'b.txt'))],
  'время правки': [() => form(file('1')), () => form(file('1', 'a.txt', 2))],
  'лишний файл': [() => form(file('1')), () => form(file('1'), file('1'))],
  'файл внутри объекта': [() => ({ file: file('1') }), () => ({ file: file('12') })],
  'размер Blob': [() => ({ part: new Blob(['1']) }), () => ({ part: new Blob(['12']) })],
  'параметры формы': [() => new URLSearchParams('a=1'), () => new URLSearchParams('a=2')],
}

/** Для каждой пары: ключ первого действия, его повтора после обрыва и другого действия. */
async function keysOfPairs(): Promise<Record<string, { repeated: boolean; distinct: boolean }>> {
  const results = await Promise.all(
    Object.entries(pairs).map(async ([name, [first, other]]) => {
      const { run } = useOperation()
      const sent: string[] = []
      const send = async (_url: string, { headers }: OperationRequestOptions) => {
        sent.push(headers['idempotency-key']!)
        throw new TypeError('Failed to fetch')
      }
      for (const body of [first(), first(), other()]) {
        // oxlint-disable-next-line no-await-in-loop -- действия идут друг за другом
        await run('/api/files', { body }, send).catch(() => undefined)
      }
      return [name, { repeated: sent[1] === sent[0], distinct: sent[2] !== sent[0] }] as const
    }),
  )
  return Object.fromEntries(results)
}

export const operationKit = { keysOfPairs }
Object.assign(globalThis, { operationKit })
