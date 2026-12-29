import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createProof, type Proof } from '../../src/realtime/client/proof.ts'
import type { Position } from '../../src/realtime/protocol.ts'
import { startPage } from './client-page.ts'

let page: ReturnType<typeof startPage>
let proof: Proof
/** How many times something published was lost. */
let lost: number
/** How many times a circle was taken away. */
let taken: number
/** What the page is reading. */
let reads: PromiseWithResolvers<void> | undefined

beforeEach(() => {
  page = startPage()
  lost = taken = 0
  reads = Promise.withResolvers()
  proof = createProof(
    {
      lost(what) {
        if (what === 'left') taken += 1
        else lost += 1
      },
      judged() {},
      underWay: () => reads?.promise,
    },
    page.clock,
  )
})
afterEach(() => {
  proof.stop()
  page.stop()
})

const at = (offset: number, epoch = 'a'): Position => ({ offset, epoch })
const joined = (position: Position) => ({ position, wasRecovering: false, recovered: false })
const back = (position: Position, recovered: boolean) => ({ position, wasRecovering: true, recovered })

test('nothing published between the reading and the joining: nothing is read again, and the first data are trusted', async () => {
  proof.seed({ all: at(5), 'user/1': at(0) })
  proof.joined('all', joined(at(5)))
  proof.joined('user/1', joined(at(0)))
  await page.pass(10_000)
  expect(lost).toBe(0)
  expect(proof.provenFrom()).toBe(0)
})

test.each([
  ['the circle has moved on', at(6)],
  ['its history is another one', at(5, 'b')],
])('%s: read again, once for all circles', async (_name, position) => {
  proof.seed({ all: at(5), 'user/1': at(0) })
  proof.joined('all', joined(position))
  proof.joined('user/1', joined(at(3)))
  await page.pass(10_000)
  expect(lost).toBe(1)
  expect(proof.provenFrom()).toBeGreaterThan(0)
})

test('positions that come after the connection are compared with what was heard meanwhile', async () => {
  proof.joined('all', joined(at(5)))
  proof.heard('all', 6)
  await page.pass(1000)
  proof.seed({ all: at(5) })
  await page.settle()
  expect(lost).toBe(1)
})

test('no positions at all: read again once, when the first read of a slow page has had its time', async () => {
  proof.joined('all', joined(at(5)))
  await page.pass(2900)
  expect(lost).toBe(0)
  expect(proof.provenFrom()).toBeUndefined()
  await page.pass(10_000)
  expect(lost).toBe(1)
})

test('no positions and nothing is being read: nobody will bring them, read again at once', async () => {
  reads = undefined
  proof.joined('all', joined(at(5)))
  proof.joined('user/1', joined(at(0)))
  await page.settle()
  expect(lost).toBe(1)
  await page.pass(10_000)
  expect(lost).toBe(1)
})

test('the last read has ended: its positions are given a moment, and without them it is read again', async () => {
  proof.joined('all', joined(at(5)))
  await page.pass(500)
  reads!.resolve()
  await page.pass(40)
  expect(lost).toBe(0)
  await page.pass(20)
  expect(lost).toBe(1)

  const late = Promise.withResolvers<void>()
  reads = late
  proof.joined('group/7', joined(at(3)))
  await page.settle()
  late.resolve()
  await page.pass(10)
  proof.seed({ 'group/7': at(3) })
  await page.pass(10_000)
  expect(lost).toBe(1)
})

test('a circle joined on the way was in no positions: read again once', async () => {
  proof.seed({ all: at(5) })
  proof.joined('all', joined(at(5)))
  await page.settle()
  proof.joined('group/7', joined(at(1)))
  await page.pass(10_000)
  expect(lost).toBe(1)
})

test('a break before it was known where the page stands: what was before the first joining is not proven by it', async () => {
  proof.joined('all', joined(at(5)))
  await page.pass(500)
  proof.joined('all', back(at(5), true))
  reads!.resolve()
  await page.pass(10_000)
  expect(lost).toBe(1)
  expect(proof.provenFrom()).toBeGreaterThan(0)
})

test('after a break: recovered is trusted, not recovered is lost, whether the history is the same or a new one', async () => {
  proof.seed({ all: at(5) })
  proof.joined('all', joined(at(5)))
  await page.settle()
  proof.heard('all', 6)
  proof.joined('all', back(at(9), true))
  await page.settle()
  expect(lost).toBe(0)
  expect(proof.provenFrom()).toBe(0)

  proof.joined('all', back(at(400), false))
  expect(lost).toBe(1)
  proof.joined('all', back(at(0, 'b'), false))
  expect(lost).toBe(2)
})

test('a circle taken away: what was read before is not trusted, though nothing was published', async () => {
  proof.seed({ all: at(5), 'group/7': at(1) })
  proof.joined('all', joined(at(5)))
  proof.joined('group/7', joined(at(1)))
  await page.settle()
  expect(proof.provenFrom()).toBe(0)
  await page.pass(1000)
  proof.left('group/7')
  expect([taken, lost]).toEqual([1, 0])
  expect(proof.provenFrom()).toBe(page.clock.now())
})
