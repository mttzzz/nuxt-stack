import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import type { Known, Report } from '../../src/test/inspect/findings.ts'
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { run } from '../test-kit/project.ts'
import { startStand } from './stand/server.ts'

/* The project's real `playwright test`: the stand itself measures the page where the test stopped. */
setDefaultTimeout(180_000)

const REPO = join(import.meta.dir, '../..')
const stand = startStand()
let dir: string

beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/e2e') })
  await mkdir(join(dir, 'node_modules/@playwright'), { recursive: true })
  await symlink(join(REPO, 'node_modules/@playwright/test'), join(dir, 'node_modules/@playwright/test'))
})
afterAll(async () => {
  await stand.stop()
  await removeFixture(dir)
})
beforeEach(async () => {
  await Promise.all(['test', '.tmp'].map((name) => rm(join(dir, name), { recursive: true, force: true })))
})

interface Suite {
  suites?: Suite[]
  specs?: { title: string; tests: { results: { status: string; errors: { message: string }[] }[] }[] }[]
}

const outcomesOf = ({ specs = [], suites = [] }: Suite): [title: string, status: string, errors: string][] => [
  ...specs.map(({ title, tests }): [string, string, string] => {
    const result = tests[0]?.results[0]
    return [title, result?.status ?? 'none', result?.errors.map(({ message }) => message).join('\n') ?? '']
  }),
  ...suites.flatMap(outcomesOf),
]

async function playwright(...args: string[]) {
  const { code, output } = await run(dir, ['bun', '--bun', 'node_modules/@playwright/test/cli.js', 'test', ...args], {
    STAND_URL: stand.origin,
  })
  const suite: Suite = await Bun.file(join(dir, 'report.json')).json()
  const report: Report | undefined = await Bun.file(join(dir, '.tmp/inspect/e2e.json'))
    .json()
    .catch(() => undefined)
  return { code, output, report, tests: outcomesOf(suite) }
}

const TRUNCATED = 'подпись усечена | /title-truncated | main > h1'
const BEYOND = 'за краем | /phone-only | main > div > button'
const GLUED = 'слова слиплись | /glued-words | main > p > span'

const knownFile = () => Bun.file(join(dir, 'test/known-findings.json'))
const entry = (reason: string): Known[string] => ({ text: '', by: 'e2e', reason })

describe('без файла известных находок', () => {
  test('находки только в отчёте, и по нему видно, что, где, сколько и как посмотреть', async () => {
    const { code, output, report, tests } = await playwright('pages')
    expect(tests.map(([title, status]) => [title, status])).toEqual([
      ['чистая страница', 'passed'],
      ['усечённый заголовок', 'passed'],
      ['кнопка за краем телефона', 'passed'],
      ['в своём контексте', 'passed'],
    ])
    expect(code).toBe(0)
    expect(report?.causes.map(({ key }) => key)).toEqual([BEYOND, TRUNCATED, GLUED])
    expect(report?.causes[0]).toEqual({
      key: BEYOND,
      text: 'за краем: button «Удалить черновик» — 348…408 при ширине 390',
      weight: 1,
      look: expect.stringMatching(/^bun --bun playwright test e2e\/pages\.e2e\.ts:\d+$/u),
      pages: ['/phone-only'],
      steps: ['390 px'],
    })
    expect(report?.causes[1]?.steps).toEqual(['1280 px', '390 px'])
    expect(report).toMatchObject({ pages: 4, failures: [], stale: [] })
    expect(output).toContain('страниц 4, находок 3, новых 3 — .tmp/inspect/e2e.json')
  })
})

describe('с файлом известных находок', () => {
  test('новая находка роняет свой тест, известная с причиной — нет, а запись без причины не действует', async () => {
    await Bun.write(knownFile(), JSON.stringify({ [TRUNCATED]: entry('полное имя — в карточке'), [GLUED]: entry(' ') }))
    const { code, report, tests } = await playwright('pages')
    expect(tests.map(([title, status]) => [title, status])).toEqual([
      ['чистая страница', 'passed'],
      ['усечённый заголовок', 'passed'],
      ['кнопка за краем телефона', 'failed'],
      ['в своём контексте', 'failed'],
    ])
    expect(code).toBe(1)
    const [, , errors] = tests[2]!
    expect(errors).toContain('за краем: button «Удалить черновик» — 348…408 при ширине 390')
    expect(errors).toContain(BEYOND)
    expect(errors).toContain('test/known-findings.json')
    expect(report?.causes.map(({ key, reason }) => [key, reason])).toEqual([
      [BEYOND, undefined],
      [TRUNCATED, 'полное имя — в карточке'],
      [GLUED, undefined],
    ])
  })

  test('запись со звёздочкой действует на любой странице', async () => {
    const everywhere = [BEYOND, TRUNCATED, GLUED].map((key) => key.replace(/\| \S+ \|/u, '| * |'))
    await Bun.write(
      knownFile(),
      JSON.stringify(Object.fromEntries(everywhere.map((key) => [key, entry('решено так')]))),
    )
    expect(await playwright('pages')).toMatchObject({ code: 0, report: { stale: [] } })
  })

  test('полный прогон называет записи, которых не встретил, а часть тестов — нет', async () => {
    const gone = 'за краем | /gone | main > button'
    const walked = 'сбой: молчит | /gone | ответ 500'
    const known: Known = { [gone]: entry('было'), [walked]: { ...entry('видит только обход'), by: 'inspect' } }
    for (const key of [BEYOND, TRUNCATED, GLUED]) known[key] = entry('решено так')
    await Bun.write(knownFile(), JSON.stringify(known))

    expect((await playwright('pages')).report).toMatchObject({ isComplete: false, stale: [] })
    await rm(join(dir, 'e2e/failed.e2e.ts'))
    const { code, output, report } = await playwright()
    expect(code).toBe(0)
    expect(report).toMatchObject({ isComplete: true, stale: [gone] })
    expect(output).toContain(`Больше не встречаются, уберите из test/known-findings.json:\n- ${gone}`)
  })

  test('--update-snapshots сам файла не заводит: им обновляют и снимки', async () => {
    const { output, report } = await playwright('pages', '--update-snapshots')
    expect(report?.causes).toHaveLength(3)
    expect(await knownFile().exists()).toBe(false)
    expect(output).toContain('пока нет test/known-findings.json')
  })

  test('--update-snapshots пишет новое с пустой причиной, убирает ушедшее и не трогает написанное человеком', async () => {
    await rm(join(dir, 'e2e/failed.e2e.ts'), { force: true })
    await Bun.write(
      knownFile(),
      JSON.stringify({
        [TRUNCATED]: entry('полное имя — в карточке'),
        'за краем | /gone | main > button': entry('было'),
      }),
    )
    const { code } = await playwright('--update-snapshots')
    expect(code).toBe(0)
    const written: Known = await knownFile().json()
    expect(Object.entries(written).map(([key, { reason }]) => [key, reason])).toEqual([
      [BEYOND, ''],
      [TRUNCATED, 'полное имя — в карточке'],
      [GLUED, ''],
    ])
    expect(written[BEYOND]).toMatchObject({ by: 'e2e', text: expect.stringContaining('Удалить черновик') })
  })
})

describe('замер не роняет тест сам', () => {
  test('зависла, ругается на ширину, закрыта, мигнула — тесты проходят, а чего не осмотрели, сказано в отчёте', async () => {
    await Bun.write(knownFile(), '{}')
    const { tests, report } = await playwright('harmless')
    expect(tests.filter(([, status]) => status !== 'passed')).toEqual([])
    expect(tests).toHaveLength(8)
    expect(report?.failures).toEqual(['/ok-shell: не кончилось за 2 с'])
    expect(report?.causes).toEqual([])
  })

  test('a run that opened no page says nothing', async () => {
    const { code, output, report } = await playwright('blank')
    expect(code).toBe(0)
    expect(report).toBeUndefined()
    expect(output).not.toContain('Осмотр страниц')
  })

  test('a page stopped before its body came is named in words', async () => {
    const { code, report } = await playwright('unopened')
    expect(code).toBe(0)
    expect(report).toMatchObject({ failures: ['/: страница не успела открыться, осматривать нечего'], causes: [] })
  })

  test('what a killed run left under the same process number is not counted', async () => {
    const { report } = await playwright('after-killed')
    expect(report).toMatchObject({ pages: 1, failures: [], causes: [] })
  })

  test('страница упавшего теста не меряется, а сказанное ею в последний миг слышно', async () => {
    await Bun.write(join(dir, 'e2e/failed.e2e.ts'), Bun.file(join(import.meta.dir, 'fixtures/e2e/e2e/failed.e2e.ts')))
    const { tests, report } = await playwright('failed')
    expect(tests.map(([title, status]) => [title, status])).toEqual([
      ['упал сам', 'failed'],
      ['в конце сказал ошибку', 'failed'],
    ])
    expect(tests[1]![2]).toContain('последнее слово теста')
    expect(report).toMatchObject({ pages: 1, causes: [] })
  })
})
