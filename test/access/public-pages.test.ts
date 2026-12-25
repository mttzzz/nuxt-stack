import { expect, test } from 'bun:test'

import { openPages, type RoutedPage } from '../../src/access/public-pages.ts'

/* `stack.access.publicPages` addresses against the page tree as `pages:resolved` provides it.
   The same setting in a build is in app.test.ts. */

const pages = (): RoutedPage[] => [
  { path: '/' },
  { path: '/docs/:pathMatch(.*)*' },
  { path: '/help', children: [{ path: '' }, { path: 'api', meta: { title: 'API' } }] },
  { path: '/:slug(.*)*' },
]

const opened = (routed: RoutedPage[], parent = ''): string[] =>
  routed.flatMap((page) => [
    ...(page.meta?.access === 'public' ? [`${parent}|${page.path}`] : []),
    ...opened(page.children ?? [], page.path),
  ])

test.each([
  ['/docs', ['|/docs/:pathMatch(.*)*']],
  ['/', ['|/', '|/:slug(.*)*']],
  ['/help', ['|/help', '/help|']],
  ['/help/api', ['/help|api']],
])('%s открывает свои страницы и только их', (address, expected) => {
  const routed = pages()
  openPages(routed, [address])
  expect(opened(routed)).toEqual(expected)
})

test('прежняя мета остаётся', () => {
  const routed = pages()
  openPages(routed, ['/help/api'])
  expect(routed[2]?.children?.[1]?.meta).toEqual({ title: 'API', access: 'public' })
})

test('адрес без страницы — ошибка сборки, а не закрытая молча страница', () => {
  expect(() => openPages(pages(), ['/docs', '/doc', '/help/v2'])).toThrow('нет страниц по адресам /doc, /help/v2')
})
