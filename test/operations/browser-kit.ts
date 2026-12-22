/* Вход страницы теста: `useOperation` собран, как в приложении. `FormData` и `URLSearchParams` проверяются только в браузере: у Bun
   они, в отличие от движков, раскрываются в JSON сами. */

import { type OperationRequestOptions, useOperation } from '../../src/operations/client.ts'

const file = (content: string, name = 'a.txt', lastModified = 1) => new File([content], name, { lastModified })

const form = (...files: (Blob | [Blob, string])[]) => {
  const data = new FormData()
  data.set('title', 'смета')
  for (const item of files) {
    if (Array.isArray(item)) data.append('files', ...item)
    else data.append('files', item)
  }
  return data
}

/* Пары «одно и то же действие» и «другое»: второе отличается от первого ровно одним. */
const pairs: Record<string, [() => unknown, () => unknown]> = {
  'размер файла': [() => form(file('1')), () => form(file('12'))],
  'имя файла': [() => form(file('1')), () => form(file('1', 'b.txt'))],
  'время правки': [() => form(file('1')), () => form(file('1', 'a.txt', 2))],
  'лишний файл': [() => form(file('1')), () => form(file('1'), file('1'))],
  'файл внутри объекта': [() => ({ file: file('1') }), () => ({ file: file('12') })],
  'параметры формы': [() => new URLSearchParams('a=1'), () => new URLSearchParams('a=2')],
}

/* Части одного файла: имя, размер и тип у них одни, а движок кладёт в `FormData` с временем самого добавления. */
const source = file('abcdef', 'big.bin')
const parts: Record<string, (n: number) => unknown> = {
  'сам кусок': (n) => source.slice(n * 3, n * 3 + 3),
  'кусок в форме': (n) => form(source.slice(n * 3, n * 3 + 3)),
  'кусок в форме под именем файла': (n) => form([source.slice(n * 3, n * 3 + 3), 'big.bin']),
}

/** Транспорт, который запоминает ключ и обрывается. */
function lost(sent: string[]) {
  return async (_url: string, { headers }: OperationRequestOptions) => {
    sent.push(headers['idempotency-key']!)
    throw new TypeError('Failed to fetch')
  }
}

const ignore = () => undefined

/** Для каждой пары: ключ первого действия, его повтора после обрыва и другого действия. */
async function keysOfPairs(): Promise<Record<string, { repeated: boolean; distinct: boolean }>> {
  const results = await Promise.all(
    Object.entries(pairs).map(async ([name, [first, other]]) => {
      const { run } = useOperation()
      const sent: string[] = []
      for (const body of [first(), first(), other()]) {
        // oxlint-disable-next-line no-await-in-loop -- действия идут друг за другом
        await run('/api/files', { body }, lost(sent)).catch(ignore)
      }
      return [name, { repeated: sent[1] === sent[0], distinct: sent[2] !== sent[0] }] as const
    }),
  )
  return Object.fromEntries(results)
}

/** Две части разом; потом повтор первой тем же объектом, после паузы: WebKit у куска в форме отдаёт текущее время. */
async function keysOfParts(): Promise<Record<string, { sent: number; distinct: boolean; repeated: boolean }>> {
  const results = await Promise.all(
    Object.entries(parts).map(async ([name, make]) => {
      const { run } = useOperation()
      const sent: string[] = []
      const bodies = [make(0), make(1)]
      await Promise.all(bodies.map((body) => run(`/api/${name}`, { body }, lost(sent)).catch(ignore)))
      const [both, distinct] = [sent.length, sent[0] !== sent[1]]
      await new Promise((resolve) => setTimeout(resolve, 20))
      await run(`/api/${name}`, { body: bodies[0] }, lost(sent)).catch(ignore)
      return [name, { sent: both, distinct, repeated: sent.at(-1) === sent[0] }] as const
    }),
  )
  return Object.fromEntries(results)
}

export const operationKit = { keysOfPairs, keysOfParts }
Object.assign(globalThis, { operationKit })
