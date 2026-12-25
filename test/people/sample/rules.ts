/* `peopleRules` on a small portal, called the way a project calls it. Not `.test.ts`: rules.test.ts runs this file once per flaw. */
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

/* The database won't accept a second one with the same address: the rules must call this only once. */
async function protectedPerson(): Promise<Person> {
  const person = await (has('test-outsiders') ? portal.outsider : portal.person)('chief', portal.owner)
  if (has('test-lost-owner')) await portal.forget(person)
  return person
}

const people = {
  ranks: ROLES,
  managers: MANAGERS,
  person: (role) => (has('test-outsiders') ? portal.outsider : portal.person)(role),
  read: portal.read,
  sessions: portal.sessionsOf,
} satisfies Partial<PeopleKit>
const ban: PeopleKit['act']['ban'] = (me, id) => call(me, 'POST', `/api/people/${id}/ban`)

const kit: PeopleKit = {
  ...people,
  protectedPerson,
  act: {
    rename: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { name: `Имя ${crypto.randomUUID()}` }),
    edit: (me, id) =>
      call(me, 'PATCH', `/api/people/${id}`, { image: `https://files.example.com/${crypto.randomUUID()}.png` }),
    changeEmail: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { email: newEmail('new') }),
    ban,
    unban: (me, id) => call(me, 'POST', `/api/people/${id}/unban`),
    remove: (me, id) => call(me, 'DELETE', `/api/people/${id}`),
  },
  setRole: (me, id, role) => call(me, 'PATCH', `/api/people/${id}`, { role }),
  saveCard: (me, id, role) =>
    call(me, 'PATCH', `/api/people/${id}`, {
      ...(!has('test-nameless-card') && { name: `Имя ${crypto.randomUUID()}` }),
      role,
    }),
  create: (me, role, email) =>
    call(me, 'POST', '/api/people', {
      name: 'Новый Человек',
      email: has('test-own-email') ? newEmail('own') : email,
      role,
    }),
  async impersonate(me, body) {
    if (has('parallel')) await portal.ownerEntersElsewhere()
    const response = await call(me, 'POST', '/api/auth/admin/impersonate-user', body)
    return has('test-lost-cookie') ? new Response(null, { status: response.status }) : response
  },
}

peopleRules(has('only-ban') ? { ...people, act: { ban } } : kit)
