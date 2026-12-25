import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PeopleKit } from '../../src/test/people/index.ts'
import { openSessionsDatabase } from '../sessions/database.ts'

/* THE RULES ARE VERIFIED BY BREAKING THINGS. A complete portal (sample/portal.ts) passes all of them. Forget one thing in it, and the rules
   that rest on that one thing go red, and only those. */

const ALLOWED = 'chief с младшим может'
const GUEST = 'гость людьми не управляет'
const USER = 'user людьми не управляет'
const SENIOR = 'admin и старший (chief)'
const OWNER = 'закреплённый владелец и равный ему'
const VISIT = 'вход «как»'
const CARDS = 'a visit leaves both cards as they are'
const CARD_RULES = ['rename', 'edit', 'change email', 'ban', 'remove', 'demote', 'save the card']

const under = (group: string, ...rules: string[]): string[] => rules.map((rule) => `${group} > ${rule}`)

const CHANGES = [
  'не переименовать',
  'не изменить карточку',
  'не заблокировать',
  'не разблокировать',
  'не сменить почту',
  'не удалить',
]
const ENTRY = ['не войти под ним', 'не войти под ним и списком из одного id']
/* The role alone and the role in a form, together with a new name. */
const both = (rule: string): string[] => [rule, `${rule} вместе с именем`]
const STRANGE = [...CHANGES, 'не повысить', 'никого не завести', 'ни под кем не войти']
const RAISE_SELF = both('себя до него не поднять')
const HIGHER = [...CHANGES, 'не понизить', ...both('никого до него не поднять'), 'не завести такого', ...ENTRY]
const OWN_EMAIL = 'сам себе почту не сменить'
const PROTECTED = [...ENTRY, 'не понизить', ...CHANGES, OWN_EMAIL]
const ONESELF = ['admin', 'chief'].flatMap((role) =>
  ['заблокировать', 'удалить', ...both('понизить')].map((word) => `${role}: себя не ${word}`),
)
const AS_ONESELF = ['admin: под собой не войти', 'chief: под собой не войти']
const OWN_CARD = 'admin: своя карточка с прежней ролью сохраняется'
const UNKNOWN = ['роли, которой нет, не назначить', 'с ролью, которой нет, никого не завести']
const FROM_VISIT = [...under(CARDS, ...CARD_RULES), ...under(VISIT, 'из него под третьим не войти')]
const ENDS = ['блокировка', 'удаление', 'понижение'].map(
  (what) => `${what} кончает входы, открытые человеком под чужим именем`,
)

/* What the portal lacks and what turns red because of it. */
const FLAWS: Record<string, string[]> = {
  'refuse-all': [
    ...under(
      ALLOWED,
      'переименовать',
      'изменить карточку',
      'сменить почту',
      'заблокировать и вернуть',
      'удалить',
      'повысить и понизить',
      'завести нового',
      'войти под ним',
    ),
    OWN_CARD,
    ...under(VISIT, 'под заблокированным не войти'),
    ...ENDS,
  ],
  'refusal-200': [
    ...under(GUEST, ...STRANGE),
    ...under(USER, ...STRANGE, ...both('себя не повысить')),
    ...under(SENIOR, ...HIGHER, ...RAISE_SELF),
    ...ONESELF,
    ...AS_ONESELF,
    ...UNKNOWN,
    ...under(OWNER, ...PROTECTED),
    ...under(VISIT, 'под заблокированным не войти'),
    ...FROM_VISIT,
  ],
  'late-check': [
    ...under(GUEST, 'ни под кем не войти'),
    ...under(
      SENIOR,
      'не переименовать',
      'не изменить карточку',
      'не сменить почту',
      'не понизить',
      ...both('никого до него не поднять'),
      ...RAISE_SELF,
      ...ENTRY,
    ),
    ...both('admin: себя не понизить'),
    ...both('chief: себя не понизить'),
    ...AS_ONESELF,
    /* The owner is left without their address and role, and can now be removed. */
    ...under(
      OWNER,
      ...ENTRY,
      'не понизить',
      'не переименовать',
      'не изменить карточку',
      'не сменить почту',
      'не удалить',
      OWN_EMAIL,
    ),
    ...under(VISIT, 'под заблокированным не войти', 'из него под третьим не войти'),
    ...under(CARDS, 'rename', 'edit', 'change email', 'demote', 'save the card'),
  ],
  'late-create': under(SENIOR, 'не завести такого'),
  'no-session': under(GUEST, ...STRANGE),
  senior: under(SENIOR, ...HIGHER),
  'no-gate senior': [...under(USER, ...STRANGE), ...under(SENIOR, ...HIGHER)],
  'self-service': [
    ...under(USER, ...both('себя не повысить')),
    ...under(SENIOR, ...RAISE_SELF),
    ...ONESELF,
    ...AS_ONESELF,
    ...under(OWNER, OWN_EMAIL),
    ...under(CARDS, ...CARD_RULES),
  ],
  'listed-id': [...under(SENIOR, ENTRY[1]!), ...under(OWNER, ENTRY[1]!)],
  'self-entry': AS_ONESELF,
  'only-named': [
    ...under(SENIOR, 'не изменить карточку'),
    ...under(OWNER, 'не изменить карточку'),
    ...under(CARDS, 'edit'),
  ],
  'else-if': [
    ...under(SENIOR, 'никого до него не поднять вместе с именем', 'себя до него не поднять вместе с именем'),
    'admin: себя не понизить вместе с именем',
    'chief: себя не понизить вместе с именем',
  ],
  oneself: [...ONESELF, ...AS_ONESELF, ...under(CARDS, ...CARD_RULES)],
  visit: FROM_VISIT,
  /* Can't sign in as an equal, but can as a junior manager, and from there a third one is one step away. */
  'strict-entry visit': [
    ...under(VISIT, 'из него под третьим не войти'),
    ...under(CARDS, 'rename', 'edit', 'change email', 'save the card'),
  ],
  owner: under(OWNER, ...PROTECTED),
  /* Without the new role the rule won't tell the old one apart either. */
  grant: [...under(SENIOR, ...both('никого до него не поднять')), OWN_CARD],
  'unknown-role': UNKNOWN,
  'banned-entry': under(VISIT, 'под заблокированным не войти'),

  'unchecked-rename': [
    ...under(SENIOR, 'не переименовать', 'не изменить карточку'),
    ...under(OWNER, 'не переименовать', 'не изменить карточку'),
    ...under(CARDS, 'rename', 'edit'),
  ],
  'only-named unchecked-email': [
    ...under(SENIOR, 'не изменить карточку', 'не сменить почту'),
    /* The owner is left without their address, and can now be removed. */
    ...under(OWNER, 'не изменить карточку', 'не сменить почту', 'не удалить', OWN_EMAIL),
    ...under(CARDS, 'edit', 'change email'),
  ],
  'unchecked-ban': [
    ...under(SENIOR, 'не заблокировать'),
    /* The ban ended the owner's sessions, so the last rule can no longer be checked in their name. */
    ...under(OWNER, 'не заблокировать', OWN_EMAIL),
    ...under(CARDS, 'ban'),
    'admin: себя не заблокировать',
    'chief: себя не заблокировать',
  ],
  /* The owner can't be banned on an intact server, so there is nothing to lift from them. */
  'unchecked-unban': under(SENIOR, 'не разблокировать'),
  'unchecked-remove': [
    ...under(SENIOR, 'не удалить'),
    /* The owner is already gone, and the last rule has no one to check. */
    ...under(OWNER, 'не удалить', OWN_EMAIL),
    ...under(CARDS, 'remove'),
    'admin: себя не удалить',
    'chief: себя не удалить',
  ],
  'only-named unchecked-role': [
    ...under(SENIOR, 'не изменить карточку', 'не понизить', ...both('никого до него не поднять'), ...RAISE_SELF),
    ...under(OWNER, 'не изменить карточку', 'не понизить'),
    ...under(CARDS, 'edit', 'demote'),
    ...both('admin: себя не понизить'),
    ...both('chief: себя не понизить'),
  ],
  'unchecked-create': under(SENIOR, 'не завести такого'),
  'unchecked-impersonate': [
    ...under(SENIOR, ...ENTRY),
    ...under(OWNER, ...ENTRY),
    ...under(VISIT, 'из него под третьим не войти'),
    ...AS_ONESELF,
  ],

  'sessions-after-ban': [ENDS[0]!],
  'sessions-after-remove': [ENDS[1]!],
  'sessions-after-role': [ENDS[2]!],

  /* The project's test itself erred: such a refusal would prove nothing, and the rule does not stay green. */
  'test-lost-owner': [...under(OWNER, ...PROTECTED), ...ENDS],
  'test-lost-cookie': FROM_VISIT,
  'test-own-sessions': [...under(ALLOWED, 'войти под ним'), ...ENDS],
  'test-blind-read': under(ALLOWED, 'изменить карточку'),
  'test-own-email': under(ALLOWED, 'завести нового'),
  'test-nameless-card': [OWN_CARD],
}
/* All rules but one need people without a session. */
const OUTSIDERS = 'test-outsiders'
const ONLY_BAN = 'only-ban'
const PARALLEL = 'parallel'

setDefaultTimeout(120_000)

interface Outcome {
  all: string[]
  failed: string[]
}

const database = await openSessionsDatabase(95)
const dir = await mkdtemp(join(tmpdir(), 'people-rules-'))

async function run(flaws: string): Promise<Outcome> {
  const report = join(dir, `${flaws.replaceAll(' ', '-') || 'whole'}.xml`)
  const concurrent = flaws === PARALLEL ? ['--concurrent'] : []
  const child = Bun.spawn(
    ['bun', 'test', './test/people/sample/rules.ts', '--reporter=junit', `--reporter-outfile=${report}`, ...concurrent],
    {
      cwd: join(import.meta.dir, '../..'),
      env: { ...process.env, PEOPLE_DATABASE: database.url, PEOPLE_FLAWS: flaws },
      stdout: 'ignore',
      stderr: 'pipe',
    },
  )
  const [output] = await Promise.all([Bun.readableStreamToText(child.stderr), child.exited])
  const file = Bun.file(report)
  if (!(await file.exists())) throw new Error(`правила не запустились:\n${output}`)
  const cases = [
    ...(await file.text()).matchAll(
      /<testcase name="(?<name>[^"]*)" classname="(?<groups>[^"]*)"[^>]*?(?:\/>|>\s*(?<failure><failure)?)/gu,
    ),
  ].map(({ groups }) => {
    /* `classname` is the groups from inner to outer; the outermost one is the same for all. */
    const [group] = groups!.groups!.split(' &gt; ').slice(0, -1)
    return { name: [group, groups!.name].filter(Boolean).join(' > '), isFailed: groups!.failure !== undefined }
  })
  return {
    all: cases.map(({ name }) => name).toSorted(),
    failed: cases
      .filter(({ isFailed }) => isFailed)
      .map(({ name }) => name)
      .toSorted(),
  }
}

/* Runs start ahead of time, four in parallel: each is its own process and seconds of waiting for the DB. */
const queues: Promise<unknown>[] = Array.from({ length: 4 }, () => Promise.resolve())
const outcomes = new Map(
  ['', OUTSIDERS, ONLY_BAN, PARALLEL, ...Object.keys(FLAWS)].map((flaws, index) => {
    const outcome = queues[index % queues.length]!.then(() => run(flaws))
    /* The error will be reported by the test that waits for this run. */
    queues[index % queues.length] = outcome.catch(() => undefined)
    return [flaws, outcome]
  }),
)

afterAll(async () => {
  await Promise.all(queues)
  await rm(dir, { recursive: true, force: true })
  await database.client.end()
})

test('целый портал проходит все правила', async () => {
  expect((await outcomes.get(''))?.failed).toEqual([])
})

test('и когда тесты идут разом, а под владельцем рядом входят другие', async () => {
  const { all } = (await outcomes.get(''))!
  expect(await outcomes.get(PARALLEL)).toEqual({ all, failed: [] })
})

test.each(Object.entries(FLAWS))('поломка %s красит своё', async (flaws, rules) => {
  expect((await outcomes.get(flaws))?.failed).toEqual(rules.toSorted())
})

test('человек, за которого тест забыл войти, красит всё, где он нужен', async () => {
  const passed = under(GUEST, 'никого не завести')
  const { all } = (await outcomes.get(''))!
  expect((await outcomes.get(OUTSIDERS))?.failed).toEqual(all.filter((rule) => !passed.includes(rule)))
})

test('чего портал не передал, о том и правил нет', async () => {
  const { all, failed } = (await outcomes.get(ONLY_BAN))!
  expect(failed).toEqual([])
  expect(all).toEqual(
    [
      ...under(ALLOWED, 'заблокировать'),
      ...[GUEST, USER, SENIOR].flatMap((group) => under(group, 'не заблокировать')),
      'admin: себя не заблокировать',
      'chief: себя не заблокировать',
      'блокировка кончает сессии человека',
    ].toSorted(),
  )
})

test('правила, которое не краснеет ни от чего, нет', async () => {
  const proven = new Set(Object.values(FLAWS).flat())
  expect((await outcomes.get(''))?.all).toEqual([...proven].toSorted())
})

/* A helper that looks the person up by id before the request, or puts the id into the URL, does not expect
   a list in `userId`: the types will tell it so. */
const postTo = (id: string): Promise<Response> => fetch(`https://app.example.com/api/people/${id}/impersonate`)
void (((_me, { userId }) => postTo(String(userId))) satisfies PeopleKit['impersonate'])
// @ts-expect-error -- `userId` can also be a list of one id
void (((_me, { userId }) => postTo(userId)) satisfies PeopleKit['impersonate'])
