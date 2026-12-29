/* PAGE ADDRESSES: routes come from the build's router, addresses with an id from links and table rows on the pages themselves. */
// @ts-ignore: a project without Playwright does not have the module
import type { Locator } from '@playwright/test'

import { pageOf } from './keys.ts'
import { until } from './wait.ts'
import type { InspectWindow } from './window.ts'

export interface Address {
  /** `/orders/[id]` */
  page: string
  /** `/orders/42` */
  path: string
}

/* A page that has an address without placeholders: an optional part of the address is simply left out. */
function staticPath(route: string): string | undefined {
  const path = route.replaceAll(/\/:\w+(?:\([^)]*\))?[?*]/gu, '')
  return path.includes(':') ? undefined : path || '/'
}

const OPENS = /откры|редакт|просмотр|правк|измен|подроб|open|edit|view|change|detail|abrir|\bver\b|cambiar/iu

/** A cell with nothing in it to press: a click there is a click on the row. */
const PLAIN = 'td:visible:not(:has(button,a,input,[role="checkbox"]))'

/**
 * Clicks through the first rows of a table towards a card behind one of them: the cells, the last button of a row and the item of its
 * menu that opens it. `links` — where those menus lead. A button in a row may delete without asking, so writes have to be refused by now.
 */
export async function openRow(
  window: InspectWindow,
  rows: Locator,
): Promise<{ isOpened: boolean; links: [route: string, path: string][] }> {
  const start = window.path()
  const links: [route: string, path: string][] = []
  const opened = { isOpened: true, links }
  const click = async (target: Locator): Promise<boolean> => {
    if ((await target.count()) === 0) return false
    await target.click({ timeout: 1_500 }).catch(() => {})
    return window.moved(start)
  }
  /* The first cell may hold an expander, a checkbox or a drag handle, and the first row may head a group: a click there opens nothing. */
  for (const index of [0, 1, 2]) {
    const plain = rows.nth(index).locator(PLAIN)
    if ((await click(plain.first())) || (await click(plain.nth(1)))) return opened
  }
  /* The last button of a row opens the card or a menu with it. The first row goes last: the button of a group header folds the group. */
  for (const index of [1, 2, 0]) {
    const button = rows.nth(index).getByRole('button').last()
    if ((await button.count()) === 0) continue
    await button.click({ timeout: 1_500 }).catch(() => {})
    await until(async () => window.path() !== start || (await window.call('popups')).length > 0, 500)
    if ((await window.call('popups')).length === 0) {
      if (await window.moved(start)) return opened
      continue
    }
    links.push(...(await window.call('links', '[role="menu"]')))
    if (await click(window.page.getByRole('menuitem', { name: OPENS }).first())) return opened
    await window.press('Escape')
  }
  /* And the first cell, in case its button is the way to the card. */
  return { isOpened: await click(rows.first().locator('td').first()), links }
}

/** Where the page's links, its table row and that row's menu lead. */
async function linksFrom(window: InspectWindow, path: string): Promise<[route: string, path: string][]> {
  window.faults = {}
  await window.open(path)
  const links = await window.call('links')

  window.faults = { writes: 'refuse' }
  const { isOpened, links: behind } = await openRow(window, window.page.locator('tbody tr'))
  links.push(...behind)
  if (isOpened) links.push([await window.call('route'), window.path()])
  return links
}

/** The link leads to the page itself, not to a search or a tab on it. */
const bare = (path: string): string => path.split(/[?#]/u)[0]!

/**
 * Addresses of all pages except `ignore`, and with `only`, of just one page, given by its name or a ready
 * address. `missing` are those no link leads to.
 * `scouts` are the windows used to view pages: the more of them, the faster.
 */
export async function findAddresses(
  scouts: readonly InspectWindow[],
  {
    params,
    ignore,
    only,
  }: { params: Readonly<Record<string, string>>; ignore: readonly string[]; only?: string | undefined },
): Promise<{ addresses: Address[]; missing: string[] }> {
  const [first] = scouts as [InspectWindow]
  await first.open('/')
  const routes = [...new Set(await first.call('routes'))].filter((route) => !route.includes('(.*)'))
  if (routes.length === 0) throw new Error('на странице нет роутера Nuxt: осматривать нечего')
  const found = new Map<string, string>()
  for (const route of routes) {
    const path = params[pageOf(route)] ?? staticPath(route)
    if (path !== undefined) found.set(route, path)
  }

  let wanted = routes.filter((route) => !ignore.includes(pageOf(route)))
  if (only !== undefined) {
    const route = routes.find((one) => pageOf(one) === only) ?? (await first.call('resolve', only))
    if (route === undefined) throw new Error(`нет страницы ${only}; есть: ${routes.map(pageOf).join(', ')}`)
    wanted = [route]
    if (pageOf(route) !== only) found.set(route, only)
  }

  const isDone = (): boolean => wanted.every((route) => found.has(route))
  /* A card's address leads further: to its edit page, to neighboring cards. Those closest to the wanted one go first. */
  const scanned = new Set<string>()
  const next = (): string | undefined => {
    const missing = wanted.find((route) => !found.has(route))?.split('/') ?? []
    const nearness = (route: string): number => {
      const parts = route.split('/')
      const differs = parts.findIndex((part, index) => part !== missing[index])
      return differs === -1 ? parts.length : differs
    }
    return [...found.keys()].filter((route) => !scanned.has(route)).toSorted((a, b) => nearness(b) - nearness(a))[0]
  }
  await Promise.all(
    scouts.map(async (scout) => {
      for (let route = next(); route !== undefined && !isDone(); route = next()) {
        scanned.add(route)
        /* A page that cannot be viewed will be reported by the inspection itself. */
        const links = await linksFrom(scout, found.get(route)!).catch(() => [])
        for (const [to, path] of links) if (!found.has(to)) found.set(to, bare(path))
      }
    }),
  )
  return {
    addresses: wanted
      .filter((route) => found.has(route))
      .map((route) => ({ page: pageOf(route), path: found.get(route)! })),
    missing: wanted.filter((route) => !found.has(route)).map(pageOf),
  }
}
