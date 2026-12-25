import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import type { Known, Report } from '../../src/test/inspect/findings.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { run } from '../test-kit/project.ts'

/* `nuxt-stack inspect` в собранном портале с каркасом Nuxt UI, входом, таблицей, формой и окном. */
setDefaultTimeout(900_000)

const CLI = 'node_modules/@mttzzz/nuxt-stack/src/cli/index.ts'
let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/portal'),
    project: ['@iconify-json', '@internationalized', '@nuxt', '@playwright', '@tanstack', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  server = spawnServer(dir, { SENTRY_DISABLED: '1' })
  origin = await listeningUrl(server)
})
afterAll(async () => {
  server?.kill()
  await server?.exited
  await removeFixture(dir)
})

beforeEach(() => rm(join(dir, 'test/known-findings.json'), { force: true }))

async function inspect(...args: string[]) {
  const { code, output } = await run(dir, ['bun', CLI, 'inspect', ...args], { STAND_URL: origin })
  const report: Report = await Bun.file(join(dir, '.tmp/inspect/pages.json'))
    .json()
    .catch(() => {
      throw new Error(`the walk left no report:\n${output}`)
    })
  return { code, output, report, keys: report.causes.map(({ key }) => key) }
}

/* Поломки, названные в страницах фикстуры, и две, с которыми приходит само уведомление Nuxt UI. */
const PLANTED = [
  /* `/orders`: кнопки шапки не оставили места заголовку. */
  'за краем | /orders | div{root} > div{right} > button{base}',
  'заголовок пропал | /orders | div{root} > div{left} > h1{title}',
  /* `/orders/[id]`: забытое поле. */
  'мусор в тексте | /orders/[id] | div{root} > div{body} > p',
  /* `/orders`: полоске о сбое чтения велели молчать, а слов о нём нет. */
  'обновление упало: молчит | * | /api/orders',
  /* `/settings`: окно, которое молчит. */
  'отказ записи: молчит | /settings | div{content} > div{footer} > button{base}',
  'подпись усечена | /orders | div{root} > div{left} > h1{title}',
  'пустота вокруг уведомления ловит нажатия | * | div(region) > ol{viewport}',
  'сбой: выдан за пустоту | /orders | страница',
  'сбой: молчит | /orders | страница',
  'страница роли открыта, а запрос отказан | * | # GET /api/settings',
  'уведомление закрыло кнопку | * | div(region) > ol{viewport}',
]

describe('nuxt-stack inspect', () => {
  test('осматривает весь портал, называет ровно то, что в нём сломано, и кончается сам', async () => {
    const { code, output, report, keys } = await inspect()
    expect(report.failures).toEqual([])
    expect(keys).toEqual(PLANTED)
    expect(report).toMatchObject({
      isComplete: true,
      pages: 5,
      stale: [],
      untried: ['поиск', 'вкладки', 'часовой пояс'],
    })
    expect(code).toBe(1)
    expect(output).toContain('Страниц 5, находок 11, новых 11 — .tmp/inspect/pages.json')
    expect(output).toContain('Проверять было нечего: поиск, вкладки, часовой пояс')
    expect(report.causes[2]).toEqual({
      key: PLANTED[2]!,
      text: 'мусор в тексте: p «Склад: undefined» — undefined',
      weight: 1,
      look: "nuxt-stack inspect --only '/orders/[id]'",
      pages: ['/orders/[id]'],
      steps: expect.arrayContaining(['телефон', 'компьютер']),
    })
  })

  test('--update записывает находки, и с причинами осмотр зелёный', async () => {
    const known = Bun.file(join(dir, 'test/known-findings.json'))
    expect(await inspect('--quick', '--only', '/orders/[id]', '--update')).toMatchObject({ code: 0 })
    const written: Known = await known.json()
    expect(written).toEqual({ [PLANTED[2]!]: { text: expect.any(String), by: 'inspect', reason: '' } })

    expect(await inspect('--quick', '--only', '/orders/[id]')).toMatchObject({ code: 1 })
    await Bun.write(known, JSON.stringify({ [PLANTED[2]!]: { ...written[PLANTED[2]!], reason: 'склада ещё нет' } }))
    const { code, report } = await inspect('--quick', '--only', '/orders/[id]')
    expect(report.causes).toEqual([expect.objectContaining({ key: PLANTED[2], reason: 'склада ещё нет' })])
    expect(code).toBe(0)
  })

  test('страница с опечаткой — код 1 и список страниц', async () => {
    const { code, output } = await run(dir, ['bun', CLI, 'inspect', '--only', '/ordres'], { STAND_URL: origin })
    expect(code).toBe(1)
    expect(output).toContain('nuxt-stack inspect: нет страницы /ordres; есть: ')
  })

  /* The last one: it takes the package away from the project. */
  test('without axe-core the walk works, and says what it does not check', async () => {
    await unlink(join(dir, 'node_modules/.bun/nuxt-stack/node_modules/axe-core'))
    const { code, output, report, keys } = await inspect('--quick', '--only', '/orders/[id]')
    expect(output).toContain('Контраст и имена не проверяются: их считает axe-core, а его нет')
    expect(output).toContain('Самопроверка: на /orders/41 увидели каждую вставленную поломку')
    expect(report.failures).toEqual([])
    expect(keys).toEqual([PLANTED[2]!])
    expect(code).toBe(1)
  })
})
