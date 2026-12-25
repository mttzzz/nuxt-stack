import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { renamings, SILENCE, visit } from '../../src/test/bad-service/server.ts'

/* The bad service itself: it keeps the client waiting as long as needed and leaves nothing behind. The clock here is real:
   sockets and Bun count the deadlines, and fake timers do not reach them. */

setDefaultTimeout(60_000)

describe.concurrent('плохая служба', () => {
  /* Longer than `Bun.serve` tolerates silence by default. */
  test('молчит, пока ждёт клиент, и соединения сама не рвёт', async () => {
    const { outcome, requests } = await visit((baseUrl) => fetch(baseUrl), SILENCE, 13_000)
    expect({ outcome, requests: requests.length }).toEqual({ outcome: undefined, requests: 1 })
  })

  const ways = ['молчит', 'цедит', 'рвёт ответ']
  test.each(ways)('%s клиенту, который не закрыл соединение, и после вызова не висит ничего', async (way) => {
    const child = Bun.spawn(['bun', './test/bad-service/sample/leaky.ts', way], {
      cwd: join(import.meta.dir, '../..'),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 15_000,
    })
    const [output, noise] = await Promise.all([
      Bun.readableStreamToText(child.stdout),
      Bun.readableStreamToText(child.stderr),
      child.exited,
    ])
    expect({ output, noise, signal: child.signalCode }).toEqual({
      output: 'клиент всё ещё ждёт: GET /items/7\n',
      noise: '',
      signal: null,
    })
  })
})

test('процесс стоял дольше срока, и отказ, который клиент готов сказать, не потерян', async () => {
  const arrived = Promise.withResolvers<void>()
  const { outcome } = await visit(
    async (baseUrl) => {
      const answer = fetch(baseUrl, { signal: AbortSignal.timeout(300) })
      await arrived.promise
      Bun.sleepSync(1200)
      return answer
    },
    () => {
      arrived.resolve()
      return SILENCE()
    },
    900,
  )
  expect(outcome).toEqual({ error: 'The operation timed out.' })
})

test('поле переименовано у всех строк разом, вложенное — тоже', () => {
  expect([...renamings([{ id: 1 }, { id: 2 }])]).toEqual([['.[].id', [{ id_new: 1 }, { id_new: 2 }]]])
  const rows = { items: [{ id: 1, owner: { id: 2 } }, { id: 3 }], next: null }
  expect(Object.fromEntries(renamings(rows))).toEqual({
    '.items': { items_new: rows.items, next: null },
    '.items[].id': { items: [{ id_new: 1, owner: { id: 2 } }, { id_new: 3 }], next: null },
    '.items[].owner': { items: [{ id: 1, owner_new: { id: 2 } }, { id: 3 }], next: null },
    '.items[].owner.id': { items: [{ id: 1, owner: { id_new: 2 } }, { id: 3 }], next: null },
    '.next': { items: rows.items, next_new: null },
  })
})
