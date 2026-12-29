import { afterAll, beforeAll, expect, test } from 'bun:test'

import { effectScope, shallowRef } from 'vue'

import { provideAccess, type SessionStore } from '../../src/access/client/store.ts'
import { useUnread } from '../../src/realtime/client/unread.ts'

beforeAll(() => {
  Object.assign(globalThis, { window: new EventTarget() })
})
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

const signedIn = (id: string | undefined): SessionStore => ({
  data: id === undefined ? null : { user: { id }, session: { id: `session-${id}` } },
  error: null,
  isPending: false,
  isRefetching: false,
  refetch: () => Promise.resolve(),
})

test('the number is told among the tabs of the person who is signed in now, and to nobody signed out', async () => {
  const scope = effectScope()
  const tab = () => {
    const session = shallowRef(signedIn(undefined))
    provideAccess({ session, abilities: {} })
    const data = shallowRef<number>()
    const dataUpdatedAt = shallowRef(0)
    const unread = scope.run(() => useUnread({ data, dataUpdatedAt }))!
    return {
      unread,
      signIn: (id: string | undefined) => (session.value = signedIn(id)),
      read(count: number, at: number) {
        data.value = count
        dataUpdatedAt.value = at
      },
    }
  }
  /* A message of a channel comes in a task of its own. */
  const told = () => Bun.sleep(50)
  const [one, other] = [tab(), tab()]
  one.read(3, 1)
  await told()
  expect(other.unread.value, 'nobody has signed in').toBeUndefined()

  one.signIn('anna')
  other.signIn('anna')
  one.read(5, 2)
  await told()
  expect(other.unread.value).toBe(5)

  other.signIn('boris')
  expect(other.unread.value, 'the number of another person').toBeUndefined()
  one.read(6, 3)
  await told()
  expect(other.unread.value).toBeUndefined()
  scope.stop()
})
