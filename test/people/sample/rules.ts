/* `peopleRules` на маленьком портале — так его зовёт проект. Не `.test.ts`: этот файл по разу на каждую поломку запускает rules.test.ts. */
import { afterAll } from 'bun:test'

import { type PeopleKit, type Person, peopleRules } from '../../../src/test/people/index.ts'
import { type Flaw, MANAGERS, newEmail, ROLES, startPortal } from './portal.ts'

const { PEOPLE_DATABASE = '', PEOPLE_FLAWS = '' } = process.env
const flaws = PEOPLE_FLAWS.split(' ') as Flaw[]
const has = (flaw: Flaw): boolean => flaws.includes(flaw)
const portal = await startPortal(PEOPLE_DATABASE, flaws)
afterAll(() => portal.stop())

const call = ({ cookie }: Person, method: string, path: string, body: object = {}): Promise<Response> =>
  fetch(`${portal.origin}${path}`, {
    method,
    headers: { cookie, origin: portal.origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

async function signInOwner(): Promise<Person> {
  const person = await (has('test-outsiders') ? portal.outsider : portal.person)('chief', portal.owner)
  if (has('test-lost-owner')) await portal.forget(person)
  return person
}
let owner: Promise<Person> | undefined

const people = {
  ranks: ROLES,
  managers: MANAGERS,
  person: (role) => (has('test-outsiders') ? portal.outsider : portal.person)(role),
  read: portal.find,
  sessions: portal.sessionsOf,
} satisfies Partial<PeopleKit>
const ban: PeopleKit['act']['ban'] = (me, id) => call(me, 'POST', `/api/people/${id}/ban`)

const kit: PeopleKit = {
  ...people,
  protectedPerson: () => (owner ??= signInOwner()),
  act: {
    rename: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { name: `Имя ${crypto.randomUUID()}` }),
    changeEmail: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { email: newEmail('new') }),
    ban,
    unban: (me, id) => call(me, 'POST', `/api/people/${id}/unban`),
    remove: (me, id) => call(me, 'DELETE', `/api/people/${id}`),
  },
  setRole: (me, id, role) => call(me, 'PATCH', `/api/people/${id}`, { role }),
  create: (me, role) => call(me, 'POST', '/api/people', { name: 'Новый Человек', email: newEmail('new'), role }),
  async impersonate(me, userId) {
    const response = await call(me, 'POST', '/api/auth/admin/impersonate-user', { userId })
    return has('test-lost-cookie') ? new Response(null, { status: response.status }) : response
  },
}

peopleRules(has('only-ban') ? { ...people, act: { ban } } : kit)
