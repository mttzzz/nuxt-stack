import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, type BrowserContext, chromium } from '@playwright/test'

import { type InspectOptions, type PagesOptions, walk } from '../../src/test/inspect/walk.ts'
import { startStand } from './stand/server.ts'

/* Обход целого портала на стенде без Nuxt: адреса, самопроверка, роли, то, что смотрят раз. Шаги страниц проверяет `act.test.ts`. */
setDefaultTimeout(300_000)

const HOME = process.cwd()
let browser: Browser
let dir: string

beforeAll(async () => {
  browser = await chromium.launch()
  dir = await mkdtemp(join(tmpdir(), 'nuxt-stack-inspect-'))
  process.chdir(dir)
})
afterAll(async () => {
  process.chdir(HOME)
  await browser.close()
  await rm(dir, { recursive: true, force: true })
})
beforeEach(() => rm(join(dir, 'test'), { recursive: true, force: true }))

const signIn = (context: BrowserContext, role: string): Promise<void> =>
  context.addCookies([{ name: 'role', value: role, domain: '127.0.0.1', path: '/' }])

async function inspect(routes: string[], pages: Partial<PagesOptions> = {}, options: InspectOptions = {}) {
  const stand = startStand(routes)
  const log: string[] = []
  try {
    const report = await walk(
      browser,
      {
        stack: {
          host: `http://127.0.0.1:${String(stand.port)}`,
          assertReady: async () => {},
          previewEnv: () => ({}),
        },
        signIn,
        roles: { админ: 'admin' },
        ...pages,
      },
      { steps: [], log: (line) => log.push(line), ...options },
    )
    return { report, log, keys: report.causes.map(({ key }) => key) }
  } finally {
    await stand.stop(true)
  }
}

describe('адреса', () => {
  test('карточку находит по строке таблицы, а страницу входа смотрит гостем', async () => {
    const { report, log } = await inspect(['/', '/orders', '/orders/:id()', '/auth/signin'])
    expect(report).toMatchObject({ pages: 4, failures: [], isComplete: true })
    expect(
      log.filter((line) => line.includes(' из 4 ')).map((line) => /из 4 (?<page>\S+):/u.exec(line)?.groups?.page),
    ).toEqual(expect.arrayContaining(['/', '/orders', '/orders/[id]', '/auth/signin']))
  })

  test('страница, на которую не ведёт ссылка, — не осмотрена, пока адрес не назовут', async () => {
    const lost = await inspect(['/', '/clients/:id()'])
    expect(lost.report.isComplete).toBe(false)
    expect(lost.report.failures).toEqual([expect.stringMatching(/^\/clients\/\[id\]: .*params/u)])
    const named = await inspect(['/', '/clients/:id()'], { params: () => ({ '/clients/[id]': '/ok-lists' }) })
    expect(named.report).toMatchObject({ pages: 2, failures: [] })
  })

  test('--only осматривает одну страницу: по имени или по готовому адресу', async () => {
    for (const only of ['/orders/[id]', '/orders/42']) {
      const { report } = await inspect(['/', '/orders', '/orders/:id()'], {}, { only })
      expect(report).toMatchObject({ pages: 1, failures: [], isComplete: false })
    }
    await expect(inspect(['/', '/orders'], {}, { only: '/ordres' })).rejects.toThrow(
      'нет страницы /ordres; есть: /, /orders',
    )
  })
})

describe('самопроверка', () => {
  test('ослепшее правило останавливает осмотр и названо', async () => {
    await expect(inspect(['/blinding'])).rejects.toThrow(
      'самопроверка: на /blinding правила не увидели вставленной поломки: видно только под мышью',
    )
  })

  test('в чистых страницах, в оболочке и вне её, видит каждую поломку', async () => {
    const { log } = await inspect(['/ok-shell', '/ok-clip'])
    expect(log[0]).toBe('Самопроверка: на /ok-shell и /ok-clip увидели каждую вставленную поломку')
  })
})

describe('раз на портал', () => {
  test('сбой чтения сессии, который выбрасывает со страницы, и страница «не найдено» не по-русски', async () => {
    const { keys } = await inspect(['/session-kick', '/auth/signin'])
    expect(keys).toEqual([
      'сбой чтения сессии выбросил со страницы | /session-kick | страница',
      'страница «не найдено» не по-русски | адрес, которого нет | страница',
    ])
  })

  test('страница, которая при сбое сессии осталась, — не находка', async () => {
    const { keys } = await inspect(['/session-stay', '/auth/signin'])
    expect(keys).toEqual(['страница «не найдено» не по-русски | адрес, которого нет | страница'])
  })

  test('роль открыла страницу, а запрос ей отказан', async () => {
    const { report } = await inspect(['/salary'], { roles: { админ: 'admin', менеджер: 'manager' } })
    expect(report.causes).toContainEqual(
      expect.objectContaining({
        key: 'страница роли открыта, а запрос отказан | * | # GET /api/salary',
        text: 'страница роли открыта, а запрос отказан: 403 GET /api/salary — менеджер',
        weight: 1,
      }),
    )
  })
})
