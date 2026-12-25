/* The test page's entry: `useOperation` is built as in the app. `FormData` and `URLSearchParams` are checked
   only in the browser: in Bun, unlike in the browser engines, they expand into JSON by themselves. */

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

/* Pairs of "the same action" and "another one": the second differs from the first in exactly one thing. */
const pairs: Record<string, [() => unknown, () => unknown]> = {
  'размер файла': [() => form(file('1')), () => form(file('12'))],
  'имя файла': [() => form(file('1')), () => form(file('1', 'b.txt'))],
  'время правки': [() => form(file('1')), () => form(file('1', 'a.txt', 2))],
  'лишний файл': [() => form(file('1')), () => form(file('1'), file('1'))],
  'файл внутри объекта': [() => ({ file: file('1') }), () => ({ file: file('12') })],
  'параметры формы': [() => new URLSearchParams('a=1'), () => new URLSearchParams('a=2')],
}

/* Parts of one file: same name, size and type, and the engine puts them into `FormData` with the time of the adding itself. */
const source = file('abcdef', 'big.bin')
const parts: Record<string, (n: number) => unknown> = {
  'сам кусок': (n) => source.slice(n * 3, n * 3 + 3),
  'кусок в форме': (n) => form(source.slice(n * 3, n * 3 + 3)),
  'кусок в форме под именем файла': (n) => form([source.slice(n * 3, n * 3 + 3), 'big.bin']),
}

/** A transport that remembers the key and breaks off. */
function lost(sent: string[]) {
  return async (_url: string, { headers }: OperationRequestOptions) => {
    sent.push(headers['idempotency-key']!)
    throw new TypeError('Failed to fetch')
  }
}

const ignore = () => undefined

/** For each pair: the key of the first action, of its retry after a break, and of the other action. */
async function keysOfPairs(): Promise<Record<string, { repeated: boolean; distinct: boolean }>> {
  const results = await Promise.all(
    Object.entries(pairs).map(async ([name, [first, other]]) => {
      const { run } = useOperation()
      const sent: string[] = []
      for (const body of [first(), first(), other()]) {
        await run('/api/files', { body }, lost(sent)).catch(ignore)
      }
      return [name, { repeated: sent[1] === sent[0], distinct: sent[2] !== sent[0] }] as const
    }),
  )
  return Object.fromEntries(results)
}

/** Two parts in parallel; then a retry of the first with the same object, after a pause:
 * for a chunk in a form WebKit returns the current time. */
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
