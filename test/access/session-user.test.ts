import { expect, test } from 'bun:test'

import { provideAccess, updateSessionUser, waitForSession } from '../../src/access/client/index.ts'
import { signedIn, startAuth } from './helpers/auth-store.ts'

/* On the real Better Auth store: the order of write and signal matters only for it. */

const nameOf = (data: unknown): unknown =>
  typeof data === 'object' && data !== null ? Reflect.get(Object(Reflect.get(data, 'user')), 'name') : undefined

async function start(name: string) {
  const auth = startAuth(signedIn({ name }))
  provideAccess({ session: auth.session, abilities: {} })
  await waitForSession({ required: true })
  return auth
}

test('новое имя видно сразу, остальное в сессии цело, а чтение, начатое до записи, прежнего не возвращает', async () => {
  const { client, server, session } = await start('Анна')
  const before = server.hold()
  void session.value.refetch()
  await before.reached
  const after = server.hold()
  server.session = signedIn({ name: 'Борис' })

  updateSessionUser(client, { id: 'u1', name: 'Борис' })
  expect(nameOf(session.value.data)).toBe('Борис')
  /* A copy: `toMatchObject` can't see through Vue proxies. */
  expect(JSON.parse(JSON.stringify(session.value.data))).toMatchObject({
    session: { id: 's1' },
    user: { permissions: ['viewUsers'] },
  })

  before.release()
  await after.reached
  expect(nameOf(session.value.data)).not.toBe('Анна')
  after.release()
  await waitForSession({ required: true })
  expect(nameOf(session.value.data)).toBe('Борис')
})

test('запись другого человека в сессию не попадает: в соседней вкладке вошёл другой', async () => {
  const { client, session } = await start('Анна')
  updateSessionUser(client, { id: 'u2', name: 'Борис' })
  expect(nameOf(session.value.data)).toBe('Анна')
})
