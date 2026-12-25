import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BODILESS, BROKEN, HOLDING, MISTAKEN, WHOLE } from './sample/clients.ts'

/* THE RULES ARE VERIFIED BY BREAKING THE CLIENT. An intact client passes them all. Forget one thing in it,
   and the rules that rest on that one thing turn red, only they, and with the words given below.
   The run goes under the unit preload, as in a project. */

const DIFFERENT = 'ответ и «такого нет» звучат по-разному'
const RENAMED = 'служба переименовала поле'
const SILENT = 'служба молчит'
const DRIPS = 'служба цедит ответ по байту'
const TORN = 'служба обрывает ответ на середине'
const BLANK = 'служба прислала пустой ответ'
const GATEWAY = 'служба не успела ответить шлюзу (504)'
const DOWN = 'служба лежит (503)'
const PAGE = 'служба прислала страницу HTML с кодом 200'
const BUSY = 'служба просит зайти через минуту (429)'
const FAILURES = [SILENT, DRIPS, TORN, BLANK, GATEWAY, DOWN, PAGE, BUSY]
const RULES = [DIFFERENT, RENAMED, ...FAILURES]
/* The clients' own rules. */
const NO_RATES = 'служба прислала пустой список'
const OCCUPIED = 'служба занята другим заказом (409)'

const WAITS = 'и клиент за 4000 мс не сказал ничего: человек всё ещё ждёт'
const FROM_MEMORY = 'а клиент к ней не обратился: ответил из памяти?'
const AGAIN = 'а клиент послал POST /items/7 ещё раз: сделанное человеком может задвоиться'
const HASTY = 'а клиент вернулся через … мс вместо 60000: его закроют надолго, и ответа не получит никто'
const asNone = (words: string): string => `а клиент отвечает как на «такого нет»: ${words}`
const asHealthy = (words: string): string => `а клиент отвечает, будто всё в порядке: ${words}`

/** Rule → what is said in it. */
type Failures = Record<string, string>

const says = (words: string, rules: readonly string[]): Failures =>
  Object.fromEntries(rules.map((rule) => [rule, `${rule}, ${words}`]))
const renamed = (sentences: Record<string, string>): Failures => ({
  [RENAMED]: Object.entries(sentences)
    .map(([field, words]) => `${RENAMED} «${field}», ${words}`)
    .join('\n'),
})
const both = (words: string): Failures => renamed({ '.id': words, '.name': words })

const FLAWS: Record<string, Failures> = {
  'без срока': says(WAITS, [SILENT, DRIPS]),
  'срок только на заголовки': says(WAITS, [DRIPS]),
  'срок только на тишину': says(WAITS, [DRIPS]),
  'заходит без конца': says(WAITS, [SILENT, DRIPS, TORN, GATEWAY, DOWN, BUSY]),
  'заходит без конца, сбой — значением': says(WAITS, [SILENT, DRIPS, TORN, GATEWAY, DOWN, BUSY]),
  'любой сбой — null': { ...both(asNone('null')), ...says(asNone('null'), FAILURES) },
  'любой сбой — «такого товара нет»': {
    ...both(asNone('"Такого товара нет"')),
    ...says(asNone('"Такого товара нет"'), FAILURES),
  },
  'любой сбой — прошлый ответ': says(asHealthy('{ id: 7, name: "Стол" }'), FAILURES),
  'нет ответа — undefined': says(asHealthy('undefined'), [SILENT, DRIPS, TORN, GATEWAY]),
  'тело не прочесть — null': { ...both(asNone('null')), ...says(asNone('null'), [DRIPS, TORN, BLANK, PAGE]) },
  'пустой ответ — null': says(asNone('null'), [BLANK]),
  'отказ — null': says(asNone('null'), [GATEWAY, DOWN, BUSY]),
  'полей не проверяет': renamed({
    '.id': asHealthy('{ id_new: 7, name: "Стол" }'),
    '.name': asHealthy('{ id: 7, name_new: "Стол" }'),
  }),
  'полей не проверяет, сбой — значением': renamed({
    '.id': asHealthy('{ ok: true, found: { id_new: 7, name: "Стол" } }'),
    '.name': asHealthy('{ ok: true, found: { id: 7, name_new: "Стол" } }'),
  }),
  'пропавшее поле — пустой список': renamed({ '.payments': asNone('{ payments: [] }') }),
  'хватает любого 2xx': says(asHealthy('undefined'), [PAGE]),
  'пустые курсы — тоже курсы': says(asHealthy('[]'), [NO_RATES]),
  'заказ вслепую ещё раз': says(AGAIN, [SILENT, DRIPS, TORN, GATEWAY]),
  'заказ ещё раз, не разобрав ответа': { ...both(AGAIN), ...says(AGAIN, [BLANK, PAGE]) },
  'паузу назначает сам': says(HASTY, [BUSY]),
  'долгую паузу урезает': says(HASTY, [BUSY]),
}

/** The project's test itself is wrong: there is nothing to compare with, and every rule says so. */
const MISTAKES: Record<string, string> = {
  'ответы одинаковы': 'здоровый ответ и «такого нет» у клиента звучат одинаково: { id: 7, name: "Стол" }',
  'слова каждый раз другие':
    'служба дважды дала здоровый ответ, а клиент сказал разное: { found: { id: 7, name: "Стол" }, asked: 1 } и { found: { id: 7, name: "Стол" }, asked: 2 }. Меняющееся уберите в `call`',
  'здоровый ответ не похож на настоящий':
    'служба дала здоровый ответ, а клиент бросил ошибку: склад ответил непонятно. Настоящая служба отвечает так же?',
  'клиент не успевает и на здоровый ответ': 'служба дала здоровый ответ, а клиент за 1000 мс не сказал ничего',
  'адрес не взят':
    'служба готова дать здоровый ответ, а клиент к ней не обратился: не взял адрес или ответил из памяти',
}

setDefaultTimeout(120_000)

const dir = await mkdtemp(join(tmpdir(), 'bad-service-'))
afterAll(() => rm(dir, { recursive: true, force: true }))

const ENTITIES: Record<string, string> = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', '#10': '\n' }
const textOf = (xml: string): string => xml.replaceAll(/&(?<name>[^;]+);/gu, (entity, name) => ENTITIES[name] ?? entity)

interface Outcome {
  all: string[]
  failed: Failures
}

/** All clients in one run: client name → its rules. */
async function runSample(): Promise<Map<string, Outcome>> {
  const [sample, preload, report] = [
    './test/bad-service/sample/rules.ts',
    './test/bad-service/sample/preload.ts',
    join(dir, 'report.xml'),
  ]
  /* The test timeout is shorter than the rules wait: `withinMs` must end them, not the timeout. */
  const flags = ['--timeout=3000', '--max-concurrency=100', '--reporter=junit', `--reporter-outfile=${report}`]
  const child = Bun.spawn(['bun', 'test', sample, '--preload', preload, ...flags], {
    cwd: join(import.meta.dir, '../..'),
    stdout: 'ignore',
    stderr: 'pipe',
  })
  const [output] = await Promise.all([Bun.readableStreamToText(child.stderr), child.exited])
  const file = Bun.file(report)
  if (!(await file.exists())) throw new Error(`правила не запустились:\n${output}`)

  const outcomes = new Map<string, Outcome>()
  for (const { groups } of (await file.text()).matchAll(
    /<testcase name="(?<rule>[^"]*)" classname="(?<client>[^:"]*): [^>]*?(?:\/>|>\s*(?:<failure [^>]*?message="(?<failure>[^"]*)")?)/gu,
  )) {
    const [client, rule] = [textOf(groups!.client!), textOf(groups!.rule!)]
    const outcome = outcomes.get(client) ?? { all: [], failed: {} }
    outcomes.set(client, outcome)
    outcome.all.push(rule)
    if (groups!.failure !== undefined) {
      outcome.failed[rule] = textOf(groups!.failure).replace(/через \d+ мс/u, 'через … мс')
    }
  }
  return outcomes
}

const outcomes = runSample()
const rulesOf = async (client: string): Promise<string[]> => (await outcomes).get(client)!.all.toSorted()
const failedOf = async (client: string): Promise<Failures> => (await outcomes).get(client)!.failed

describe('целый клиент проходит все правила', () => {
  test.each(Object.keys({ ...WHOLE, ...BODILESS, ...HOLDING }))('%s', async (client) => {
    expect(await failedOf(client)).toEqual({})
  })
})

describe('что забыли, то и красно', () => {
  test.each(Object.keys(BROKEN))('%s', async (client) => {
    expect(await failedOf(client)).toEqual(FLAWS[client]!)
  })

  test('правила, которое не краснеет ни от чего, нет', () => {
    const proven = new Set(Object.values(FLAWS).flatMap((failures) => Object.keys(failures)))
    expect(FAILURES.concat(RENAMED).filter((rule) => !proven.has(rule))).toEqual([])
  })
})

describe('ошибся сам тест проекта', () => {
  test.each(Object.entries(MISTAKES))('%s — красно всё', async (client, sentence) => {
    expect(await failedOf(client)).toEqual(Object.fromEntries(RULES.map((rule) => [rule, sentence])))
  })

  test('дальше клиент отвечает из памяти — красно всё, где служба ведёт себя плохо', async () => {
    const failed = await failedOf('дальше клиент отвечает из памяти')
    expect(failed).toEqual({ ...both(FROM_MEMORY), ...says(FROM_MEMORY, FAILURES) })
  })

  test('каждая ошибка проверена', () => {
    expect(Object.keys(MISTAKEN).toSorted()).toEqual(
      [...Object.keys(MISTAKES), 'дальше клиент отвечает из памяти'].toSorted(),
    )
  })
})

test('правила ставятся по тому, что служба умеет', async () => {
  expect(await rulesOf('целый')).toEqual(RULES.toSorted())
  expect(await rulesOf('целый, без тела')).toEqual([DIFFERENT, SILENT, GATEWAY, DOWN, PAGE, BUSY].toSorted())
  expect(await rulesOf('целый, заказ')).toEqual([...RULES, OCCUPIED].toSorted())
})
