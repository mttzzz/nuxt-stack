import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import { buildNuxt, loadNuxt } from '@nuxt/kit'
import type { Nitro } from 'nitro/types'
import type { Nuxt, NuxtPage } from 'nuxt/schema'

import { type OpenPages, setupOpenPages } from '../../src/open-pages/setup.ts'
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* What the setting tells the build: which addresses the server considers closed and what the build fails on.
   The pages themselves are in app.test.ts. */

setDefaultTimeout(60_000)

const PAGES: NuxtPage[] = [
  { path: '/' },
  { path: '/docs', children: [{ path: '' }, { path: ':id()' }, { path: 'intro', meta: { access: 'public' } }] },
  { path: '/old', redirect: '/about' },
  { path: '/about', meta: { access: 'public' } },
  { path: '/cards/:id()', meta: { access: 'public' } },
  { path: '/auth/signin', meta: { access: 'public' } },
  { path: '/login', meta: { access: 'public' } },
  { path: '/:slug(.*)*' },
]
const FORM: OpenPages = { '/auth/signin': 'form' }

let dir: string
beforeAll(async () => {
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['@nuxt', 'tailwindcss'] })
})
afterAll(() => removeFixture(dir))

/** Whether the server redirects a guest away from an address; `undefined`: it redirects from none. */
type Leads = ((path: string) => boolean) | undefined

async function leadsOf({ options }: { options: Pick<Nitro['options'], 'virtual'> }): Promise<Leads> {
  const contents = options.virtual['#nuxt-stack/open-pages']
  if (typeof contents !== 'function') throw new Error('настройки серверу не переданы')
  const code = (await contents()).replace(/^export \{ default as renderer \}.*$/mu, '')
  const { guests }: { guests?: { closed: RegExp; open: RegExp } } = await import(
    `data:text/javascript,${encodeURIComponent(code)}`
  )
  return guests && ((path) => guests.closed.test(path) && !guests.open.test(path))
}

async function setup(
  openPages: OpenPages,
  { hasAccess = true, hasRenderer = true, edit = (_nuxt: Nuxt): void => {} } = {},
): Promise<Leads> {
  const nuxt = await loadNuxt({ cwd: dir, ready: false })
  try {
    edit(nuxt)
    nuxt.runWithContext(() => {
      setupOpenPages(openPages, hasAccess, nuxt)
    })
    await nuxt.callHook('pages:resolved', PAGES)
    const nitro = { options: { renderer: hasRenderer && { handler: '/renderer.mjs' }, virtual: {} } }
    await nuxt.callHook('nitro:init', nitro as unknown as Nitro)
    return await leadsOf(nitro)
  } finally {
    await nuxt.close()
  }
}

describe('с каких адресов сервер уводит гостя', () => {
  test('с закрытых страниц, а не с открытых, чужих и тех, что ведут дальше сами', async () => {
    const leads = await setup(FORM)
    const found = [
      '/',
      '/docs',
      '/docs/7',
      '/DOCS/',
      '/docs/intro',
      '/old',
      '/about',
      '/cards/1',
      '/auth/signin',
      '/login',
      '/nothing',
      '/docs/7/8',
    ].filter((path) => leads?.(path))
    expect(found).toEqual(['/', '/docs', '/docs/7', '/DOCS/'])
  })

  test.each<[name: string, openPages: OpenPages, hasAccess: boolean]>([
    ['страницы не помечены для stack.access', FORM, false],
    ['вход у проекта на своём адресе', { '/login': 'form' }, true],
    ['форма входа рисуется браузером', { '/cards/**': 'document' }, true],
  ])('ни с каких: %s', async (_name, openPages, hasAccess) => {
    expect(await setup(openPages, { hasAccess })).toBeUndefined()
  })

  test('пометки страниц видны и там, где ранний запрос сессии выключен', async () => {
    process.env.FIXTURE_CLOSED = '1'
    const nuxt = await loadNuxt({
      cwd: dir,
      overrides: {
        _prepare: true,
        /* As of version 5, Nuxt itself reads the extra `definePageMeta` fields too. */
        future: { compatibilityVersion: 4 },
        stack: { access: { earlySession: false }, openPages: FORM },
      } as object,
    })
    delete process.env.FIXTURE_CLOSED
    try {
      let nitro: Nitro | undefined
      nuxt.hook('nitro:init', (created) => {
        nitro = created
      })
      await nuxt.ready()
      await buildNuxt(nuxt)
      const leads = await leadsOf(nitro!)
      expect([leads?.('/orders'), leads?.('/about')]).toEqual([true, false])
    } finally {
      await nuxt.close()
    }
  })
})

describe('сборка падает', () => {
  test('на адресе, которому не нашлось страницы', async () => {
    const typos: OpenPages = { '/auth/singin': 'form', '/card/**': 'document', '/cards/**': 'document' }
    await expect(setup(typos)).rejects.toThrow('нет страниц по адресам /auth/singin, /card/**')
  })

  test('на форме без точного адреса', async () => {
    await expect(setup({ '/auth/**': 'form' })).rejects.toThrow('точный адрес')
  })

  test('когда остальные страницы рисует сервер, а не браузер', async () => {
    const edit = (nuxt: Nuxt): void => {
      nuxt.options.ssr = true
    }
    await expect(setup(FORM, { edit })).rejects.toThrow('ssr: false')
    await setup(FORM, {
      edit(nuxt) {
        edit(nuxt)
        nuxt.options.routeRules['/**'] = { ssr: false }
      },
    })
  })

  test('у приложения не в корне сайта', async () => {
    const edit = (nuxt: Nuxt): void => {
      nuxt.options.app.baseURL = '/portal/'
    }
    await expect(setup(FORM, { edit })).rejects.toThrow('app.baseURL')
  })

  test('когда ошибку страницы без скриптов рисовал бы другой запрос', async () => {
    const edit = (nuxt: Nuxt): void => {
      nuxt.options.experimental.inlineErrorRendering = false
    }
    await expect(setup({ '/cards/**': 'document' }, { edit })).rejects.toThrow('compatibilityVersion: 5')
    await setup(FORM, { edit })
  })

  test('когда рисовать страницы некому', async () => {
    await expect(setup(FORM, { hasRenderer: false })).rejects.toThrow('нет рендерера')
  })
})
