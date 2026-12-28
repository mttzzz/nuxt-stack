import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createProof, type Proof } from '../../src/realtime/client/proof.ts'
import type { Position } from '../../src/realtime/protocol.ts'
import { startPage } from './client-page.ts'

let page: ReturnType<typeof startPage>
let proof: Proof
/** For how many tabs what was published is lost. */
let lost: number[]

beforeEach(() => {
  page = startPage()
  lost = []
  proof = createProof({ lost: (n) => lost.push(n), judged() {} }, page.clock)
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
  expect(lost).toEqual([])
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
  expect(lost).toEqual([1])
  expect(proof.provenFrom()).toBeGreaterThan(0)
})

test('positions that come after the connection are compared with what was heard meanwhile', async () => {
  proof.joined('all', joined(at(5)))
  proof.heard('all', 6, 3)
  await page.pass(1000)
  proof.seed({ all: at(5) })
  await page.settle()
  expect(lost).toEqual([1])
})

test('no positions at all: read again once, when the first read of a slow page has had its time', async () => {
  proof.joined('all', joined(at(5)))
  await page.pass(2900)
  expect(lost).toEqual([])
  expect(proof.provenFrom()).toBeUndefined()
  await page.pass(10_000)
  expect(lost).toEqual([1])
})

test('a circle joined on the way was in no positions: read again once', async () => {
  proof.seed({ all: at(5) })
  proof.joined('all', joined(at(5)))
  await page.settle()
  proof.joined('group/7', joined(at(1)))
  await page.pass(10_000)
  expect(lost).toEqual([1])
})

test('after a break: recovered is trusted; not recovered is one tab that was away, or everybody when the history is a new one', async () => {
  proof.seed({ all: at(5) })
  proof.joined('all', joined(at(5)))
  await page.settle()
  proof.heard('all', 6, 1500)
  proof.joined('all', back(at(9), true))
  await page.settle()
  expect(lost).toEqual([])
  expect(proof.provenFrom()).toBe(0)

  proof.joined('all', back(at(400), false))
  expect(lost).toEqual([1])
  proof.joined('all', back(at(0, 'b'), false))
  expect(lost).toEqual([1, 1500])
})
