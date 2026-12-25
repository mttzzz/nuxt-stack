import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openSessionsDatabase } from '../sessions/database.ts'

/* ПРАВИЛА ПРОВЕРЕНЫ ПОЛОМКОЙ. Целый портал (sample/portal.ts) проходит их все. Забыли в нём одно — краснеют правила, которые держатся на
   этом одном, и только они. */

const GUEST = 'гость людьми не управляет'
const USER = 'user людьми не управляет'
const SENIOR = 'admin и старший (chief)'
const OWNER = 'закреплённый владелец и равный ему'
const VISIT = 'вход «как»'

const under = (group: string, ...rules: string[]): string[] => rules.map((rule) => `${group} > ${rule}`)

const CHANGES = ['не переименовать', 'не заблокировать', 'не разблокировать', 'не сменить почту', 'не удалить']
const LISTED = 'не войти под ним и списком из одного id'
const STRANGE = [...CHANGES, 'не повысить', 'никого не завести', 'ни под кем не войти']
const HIGHER = [...CHANGES, 'не понизить', 'никого до него не поднять', 'не завести такого', 'не войти под ним', LISTED]
const OWN_EMAIL = 'сам себе почту не сменить'
const PROTECTED = ['не войти под ним', LISTED, 'не понизить', ...CHANGES, OWN_EMAIL]
const ONESELF = ['admin', 'chief'].flatMap((role) =>
  ['заблокировать', 'удалить', 'понизить'].map((word) => `${role}: себя не ${word}`),
)
const UNKNOWN = ['роли, которой нет, не назначить', 'с ролью, которой нет, никого не завести']
const FROM_VISIT = [
  'из него себя настоящего не заблокировать',
  'из него себя настоящего не удалить',
  'из него себя настоящего не понизить',
  'из него под третьим не войти',
]
const ENDS = ['блокировка', 'удаление', 'понижение'].map(
  (what) => `${what} кончает входы, открытые человеком под чужим именем`,
)

/* Чего в портале нет и что от этого краснеет. */
const FLAWS: Record<string, string[]> = {
  'refuse-all': [
    ...under(
      'chief с младшим может',
      'переименовать',
      'сменить почту',
      'заблокировать и вернуть',
      'удалить',
      'повысить и понизить',
      'завести нового',
      'войти под ним',
    ),
    ...under(VISIT, 'под заблокированным не войти'),
    ...ENDS,
  ],
  'refusal-200': [
    ...under(GUEST, ...STRANGE),
    ...under(USER, ...STRANGE, 'себя не повысить'),
    ...under(SENIOR, ...HIGHER, 'себя до него не поднять'),
    ...ONESELF,
    ...UNKNOWN,
    ...under(OWNER, ...PROTECTED),
    ...under(VISIT, 'под заблокированным не войти', ...FROM_VISIT),
  ],
  'late-check': [
    ...under(
      SENIOR,
      'не переименовать',
      'не сменить почту',
      'не понизить',
      'никого до него не поднять',
      'себя до него не поднять',
      'не войти под ним',
      LISTED,
    ),
    'admin: себя не понизить',
    'chief: себя не понизить',
    /* Владелец остался без своего адреса и роли, и удалить его уже можно. */
    ...under(
      OWNER,
      'не войти под ним',
      LISTED,
      'не понизить',
      'не переименовать',
      'не сменить почту',
      'не удалить',
      OWN_EMAIL,
    ),
    ...under(
      VISIT,
      'под заблокированным не войти',
      'из него себя настоящего не понизить',
      'из него под третьим не войти',
    ),
  ],
  'no-session': under(GUEST, ...STRANGE),
  senior: under(SENIOR, ...HIGHER),
  'no-gate senior': [...under(USER, ...STRANGE), ...under(SENIOR, ...HIGHER)],
  'self-service': [
    ...under(USER, 'себя не повысить'),
    ...under(SENIOR, 'себя до него не поднять'),
    ...ONESELF,
    ...under(OWNER, OWN_EMAIL),
  ],
  'listed-id': [...under(SENIOR, LISTED), ...under(OWNER, LISTED)],
  oneself: ONESELF,
  visit: under(VISIT, ...FROM_VISIT),
  owner: under(OWNER, ...PROTECTED),
  grant: under(SENIOR, 'никого до него не поднять'),
  'unknown-role': UNKNOWN,
  'banned-entry': under(VISIT, 'под заблокированным не войти'),

  'unchecked-rename': [...under(SENIOR, 'не переименовать'), ...under(OWNER, 'не переименовать')],
  /* Владелец остался без своего адреса, и удалить его уже можно. */
  'unchecked-email': [
    ...under(SENIOR, 'не сменить почту'),
    ...under(OWNER, 'не сменить почту', 'не удалить', OWN_EMAIL),
  ],
  'unchecked-ban': [
    ...under(SENIOR, 'не заблокировать'),
    /* Сессии владельца блокировка кончила, и от его имени последнее правило уже не спросить. */
    ...under(OWNER, 'не заблокировать', OWN_EMAIL),
    ...under(VISIT, 'из него себя настоящего не заблокировать'),
    'admin: себя не заблокировать',
    'chief: себя не заблокировать',
  ],
  'unchecked-unban': [...under(SENIOR, 'не разблокировать'), ...under(OWNER, 'не разблокировать')],
  'unchecked-remove': [
    ...under(SENIOR, 'не удалить'),
    /* Владельца уже нет, и последнему правилу проверить некого. */
    ...under(OWNER, 'не удалить', OWN_EMAIL),
    ...under(VISIT, 'из него себя настоящего не удалить'),
    'admin: себя не удалить',
    'chief: себя не удалить',
  ],
  'unchecked-role': [
    ...under(SENIOR, 'не понизить', 'никого до него не поднять', 'себя до него не поднять'),
    ...under(OWNER, 'не понизить'),
    ...under(VISIT, 'из него себя настоящего не понизить'),
    'admin: себя не понизить',
    'chief: себя не понизить',
  ],
  'unchecked-create': under(SENIOR, 'не завести такого'),
  'unchecked-impersonate': [
    ...under(SENIOR, 'не войти под ним', LISTED),
    ...under(OWNER, 'не войти под ним', LISTED),
    ...under(VISIT, 'из него под третьим не войти'),
  ],

  'sessions-after-ban': [ENDS[0]!],
  'sessions-after-remove': [ENDS[1]!],
  'sessions-after-role': [ENDS[2]!],

  /* Ошибся сам тест проекта: такой отказ ничего не доказал бы, и зелёным правило не остаётся. */
  'test-lost-owner': [...under(OWNER, ...PROTECTED), ...ENDS],
  'test-lost-cookie': under(VISIT, ...FROM_VISIT),
  'test-own-sessions': ENDS,
}
/* Люди без сессии нужны всем правилам, кроме одного. */
const OUTSIDERS = 'test-outsiders'
const ONLY_BAN = 'only-ban'

setDefaultTimeout(120_000)

interface Outcome {
  all: string[]
  failed: string[]
}

const database = await openSessionsDatabase(95)
const dir = await mkdtemp(join(tmpdir(), 'people-rules-'))

async function run(flaws: string): Promise<Outcome> {
  const report = join(dir, `${flaws.replaceAll(' ', '-') || 'whole'}.xml`)
  const child = Bun.spawn(
    ['bun', 'test', './test/people/sample/rules.ts', '--reporter=junit', `--reporter-outfile=${report}`],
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
    /* `classname` — группы от внутренней к внешней; внешняя у всех одна. */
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

/* Запуски идут заранее, по четыре разом: каждый — свой процесс и секунды ожидания базы. */
const queues: Promise<unknown>[] = Array.from({ length: 4 }, () => Promise.resolve())
const outcomes = new Map(
  ['', OUTSIDERS, ONLY_BAN, ...Object.keys(FLAWS)].map((flaws, index) => {
    const outcome = queues[index % queues.length]!.then(() => run(flaws))
    /* Об ошибке скажет тест, который этого запуска ждёт. */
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
      ...under('chief с младшим может', 'заблокировать'),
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
