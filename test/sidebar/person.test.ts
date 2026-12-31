import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from 'playwright-core'

import { engines } from '../errors/helpers/browsers.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

/* The person at the bottom of a sidebar, in a production build. */
setDefaultTimeout(120_000)

let dir: string
let server: ReturnType<typeof spawnServer>
let origin: string

beforeAll(async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, '../defaults/fixtures/ui'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  server = spawnServer(dir, {})
  origin = await listeningUrl(server)
})
afterAll(async () => {
  server.kill()
  await server.exited
  await removeFixture(dir)
})

const ANNA = { id: 'u1', name: 'Анна Ким', email: 'anna@example.com' }
const own = (user: object = ANNA) => ({ session: { id: 's' }, user })
const VISIT = { session: { id: 's', impersonatedBy: 'u9' }, user: ANNA }
const LONG = 'Константинопольская-Преображенская Александра'

describe.each(engines)('$name', ({ launch }) => {
  let browser: Browser
  let context: BrowserContext
  let page: Page
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser.close())
  afterEach(() => context.close())

  async function open(
    session: object | undefined,
    query: Record<string, string> = {},
    options: BrowserContextOptions = {},
  ): Promise<void> {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options })
    page = await context.newPage()
    const words = new URLSearchParams({ ...(session && { session: JSON.stringify(session) }), ...query })
    await page.goto(`${origin}/person?${words.toString()}`)
    await page.getByTestId('asked').waitFor({ state: 'attached' })
  }
  const sidebar = (): Locator => page.getByTestId('ours')
  const entry = (): Locator => sidebar().getByRole('link', { name: 'Заявки' })
  const bar = (): Locator => page.getByTestId('bar')
  const rect = (place: Locator): Promise<DOMRect> =>
    place.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect)
  const middle = async (place: Locator): Promise<number> => {
    const { left, width } = await rect(place)
    return left + width / 2
  }
  const asked = (): Promise<string> => page.getByTestId('asked').innerText()
  async function until(read: () => Promise<unknown>, expected: unknown, ms = 4000): Promise<void> {
    const deadline = Date.now() + ms
    while (Date.now() < deadline && !Bun.deepEquals(await read(), expected)) await page.waitForTimeout(50)
    expect(await read()).toEqual(expected)
  }
  async function collapse(): Promise<void> {
    await sidebar().getByRole('button').first().click()
    await until(async () => (await rect(sidebar())).width, 64)
    await page.mouse.move(700, 700)
  }

  test('the name and the e-mail lead to the own page, the picture stands under the icons, nothing to sign out with', async () => {
    await open(own(), { page: '' })
    const link = sidebar().getByRole('link', { name: 'Анна Ким anna@example.com' })
    const line = sidebar().getByTestId('line')
    expect((await rect(link)).width).toBe((await rect(line)).width)
    const picture = await middle(link.locator('[data-slot=root]'))
    expect(picture).toBeCloseTo(await middle(line.locator('.iconify, svg')), 0)
    expect(picture).toBeCloseTo(await middle(entry().locator('[data-slot=linkLeadingIcon]')), 0)
    const [name, email] = [await rect(link.getByText('Анна Ким')), await rect(link.getByText('anna@example.com'))]
    expect([email.left, email.top >= name.bottom]).toEqual([name.left, true])
    expect(
      await sidebar()
        .getByRole('button', { name: /Выйти|Вернуться/u })
        .count(),
    ).toBe(0)

    /* The project has not switched `stack.avatars` on, and the initials are drawn as anywhere else. */
    const colour = await link.getByText('АК').evaluate((element) => getComputedStyle(element).color)
    expect(colour).toMatch(/^(?:rgb\(255, 255, 255\)|oklch\(1 0 0\))$/u)

    expect(await link.getAttribute('aria-current')).toBeNull()
    await link.click()
    await page.waitForURL('**/person/own')
    /* The page it leads to is marked for the eye and for a screen reader, as the entries of the menu are. */
    await until(() => link.getAttribute('aria-current'), 'page')
    expect(await link.evaluate((element) => element.classList.contains('bg-elevated'))).toBe(true)
  })

  test('collapsed: on the line of the icons, with a tooltip', async () => {
    await open(own(), { page: '' })
    await collapse()
    const link = sidebar().getByRole('link', { name: 'Профиль: Анна Ким' })
    expect(await middle(link)).toBeCloseTo(await middle(sidebar().getByTestId('line')), 0)
    expect(await middle(link)).toBeCloseTo(await middle(entry().locator('[data-slot=linkLeadingIcon]')), 0)
    await link.hover()
    await page.getByRole('tooltip', { name: /Профиль: Анна Ким\s+anna@example\.com/u }).waitFor()
  })

  test('a long name or address is cut, and only then a tooltip has both whole', async () => {
    await open(own({ ...ANNA, name: LONG }), { page: '' })
    const link = sidebar().getByRole('link', { name: LONG })
    expect((await rect(link)).right).toBeLessThanOrEqual((await rect(sidebar())).right)
    await link.hover()
    await page.getByRole('tooltip', { name: LONG }).waitFor()
    await context.close()
    const address = 'aleksandra.konstantinopolskaya@example.com'
    await open(own({ ...ANNA, email: address }), { page: '' })
    await sidebar().getByRole('link', { name: address }).hover()
    await page.getByRole('tooltip', { name: address }).waitFor()
    await context.close()

    await open(own(), { page: '' })
    await sidebar().getByRole('link', { name: 'Анна Ким' }).hover()
    await page.waitForTimeout(800)
    expect(await page.getByRole('tooltip').count()).toBe(0)
  })

  test('without a name the e-mail stands there, a name of the portal comes first, and without a session nothing does', async () => {
    await open(own({ ...ANNA, name: ' ' }), { page: '' })
    await sidebar().getByRole('link', { name: 'anna@example.com', exact: true }).waitFor()
    expect(await sidebar().getByText('anna@example.com').count()).toBe(1)
    await context.close()
    await open(own({ ...ANNA, name: 'Anna@Example.com' }), { page: '' })
    await sidebar().getByRole('link', { name: 'Anna@Example.com', exact: true }).waitFor()
    await context.close()
    await open(own(), { page: '', name: 'Ким А.' })
    await sidebar().getByRole('link', { name: 'Ким А.' }).waitFor()
    await context.close()
    await open(undefined, { page: '' })
    expect(await page.locator('[data-nuxt-stack-person]').count()).toBe(0)
  })

  test('without a page of its own «Выйти» stands beside the name, and the name is no button', async () => {
    await open(own())
    expect(await sidebar().getByRole('link', { name: 'Анна Ким' }).count()).toBe(0)
    const exit = () => sidebar().getByRole('button', { name: 'Выйти' })
    expect((await rect(exit())).left).toBeGreaterThanOrEqual((await rect(sidebar().getByText('Анна Ким'))).right)
    expect(
      await sidebar()
        .getByText('Анна Ким')
        .evaluate((element) => element.closest('button')),
    ).toBeNull()
    await exit().hover()
    await page.getByRole('tooltip', { name: 'Выйти' }).waitFor()
    await exit().click()
    await until(asked, 'exit')
    await context.close()

    await open(own({ ...ANNA, name: LONG }))
    await sidebar().getByText(LONG).hover()
    await page.getByRole('tooltip', { name: LONG }).waitFor()
    await exit().click()
    await until(asked, 'exit')
    await context.close()

    await open(own())
    await collapse()
    expect(await middle(exit())).toBeCloseTo(await middle(sidebar().getByTestId('line')), 0)
    expect(await sidebar().getByRole('img', { name: 'Анна Ким' }).count()).toBe(1)
  })

  test('what the portal puts at the end of the line is a press of its own; the words give way to it', async () => {
    const money = () => sidebar().getByTestId('money')
    await open(own({ ...ANNA, name: 'Ким' }), { page: '', end: '' })
    const { width } = await rect(money())
    await context.close()

    await open(own({ ...ANNA, name: LONG }), { page: '', end: '' })
    const link = sidebar().getByRole('link', { name: LONG })
    expect((await rect(money())).width).toBe(width)
    expect((await rect(link)).right).toBeLessThanOrEqual((await rect(money())).left)
    expect((await rect(money())).right).toBeLessThanOrEqual((await rect(sidebar())).right)
    await link.hover()
    await page.getByRole('tooltip', { name: LONG }).waitFor()
    await money().click()
    await until(asked, 'money')
    expect(new URL(page.url()).pathname).toBe('/person')
    await collapse()
    expect(await money().count()).toBe(0)
    await context.close()

    /* Whoever looks with somebody's eyes looks at his money too: in the row of the name, the way back under both. */
    await open(VISIT, { page: '', end: '' })
    const back = await rect(sidebar().getByRole('button', { name: 'Вернуться к себе' }))
    const name = await rect(sidebar().getByRole('link', { name: 'Анна Ким' }))
    const sum = await rect(money())
    expect(sum.width).toBe(width)
    /* Both end on one line, clear of the ring around the block. */
    expect(sum.right).toBeCloseTo(back.right, 0)
    expect([sum.left >= name.right, back.top >= sum.bottom, back.top >= name.bottom]).toEqual([true, true, true])
    expect((sum.top + sum.bottom) / 2).toBeCloseTo((name.top + name.bottom) / 2, 0)
  })

  test.each<[string, object]>([
    ['his own', own()],
    ['on a visit', VISIT],
  ])('with something at its end the line is one plate under the mouse, %s', async (_name, session) => {
    await open(session, { page: '', end: '' })
    const row = sidebar().locator('[data-person-row]')
    const link = sidebar().getByRole('link', { name: 'Анна Ким' })
    const money = sidebar().getByTestId('money')
    const grounds = async () => {
      const [line, alone, sum] = await Promise.all(
        [row, link, money].map((place) => place.evaluate((element) => getComputedStyle(element).backgroundColor)),
      )
      const isClear = (colour?: string) => colour === 'rgba(0, 0, 0, 0)'
      return { line: !isClear(line), own: !isClear(alone), sum: !isClear(sum) }
    }
    await until(grounds, { line: false, own: false, sum: false })
    await link.hover()
    await until(grounds, { line: true, own: false, sum: false })
    const [line, sum] = [await rect(row), await rect(money)]
    expect(line.left).toBe((await rect(link)).left)
    /* Something of the plate is left around the sum, so the portal needs no margin of its own. */
    expect(line.right - sum.right).toBeGreaterThanOrEqual(4)
    expect([line.top < sum.top, line.bottom > sum.bottom]).toEqual([true, true])
    /* The sum is a press of its own, and says so alone. */
    await money.hover()
    await until(grounds, { line: false, own: false, sum: true })
    await link.click()
    await page.waitForURL('**/person/own')
    await page.mouse.move(700, 400)
    await until(grounds, { line: true, own: false, sum: false })
  })

  test('the plate of a visit keeps clear of the ring, and the picture stays under the icons', async () => {
    await open(VISIT, { page: '' })
    const block = await rect(sidebar().locator('[data-nuxt-stack-person]'))
    const row = sidebar().locator('[data-person-row]')
    const plate = await rect(row)
    expect([plate.left - block.left, block.right - plate.right]).toEqual([2, 2])
    const link = sidebar().getByRole('link', { name: 'Анна Ким' })
    expect(await middle(link.locator('[data-slot=root]'))).toBeCloseTo(
      await middle(sidebar().getByTestId('line').locator('.iconify, svg')),
      0,
    )
    const ground = (place: Locator) => place.evaluate((element) => getComputedStyle(element).backgroundColor)
    expect(await ground(row)).toBe('rgba(0, 0, 0, 0)')
    await link.hover()
    await until(async () => (await ground(row)) !== 'rgba(0, 0, 0, 0)', true)
    expect(await ground(link)).toBe('rgba(0, 0, 0, 0)')

    await collapse()
    const [ring, picture] = [
      await rect(sidebar().locator('[data-nuxt-stack-person]')),
      await rect(sidebar().locator('[data-person]')),
    ]
    expect([picture.left > ring.left, picture.right < ring.right]).toEqual([true, true])
  })

  test('an «enter as» visit: whose eyes these are and the way back, whatever the shape, and nobody signs the person out', async () => {
    await open(VISIT)
    const block = sidebar().getByRole('group', { name: 'Вы смотрите как Анна Ким' })
    await block.getByText('Вы смотрите как').waitFor()
    expect(await page.getByRole('button', { name: 'Выйти' }).count()).toBe(0)
    await block.getByRole('button', { name: 'Вернуться к себе' }).click()
    await until(asked, 'back')

    await bar().getByRole('button', { name: 'Вернуться к себе' }).click()
    await until(asked, 'back back')
    await collapse()
    const back = block.getByRole('button', { name: 'Вернуться к себе' })
    expect(await middle(back)).toBeCloseTo(await middle(sidebar().getByTestId('line')), 0)
    await back.hover()
    await page.getByRole('tooltip', { name: 'Вернуться к себе' }).waitFor()
    await back.click()
    await until(asked, 'back back back')
  })

  test('a dropped connection is tried again without a word; a refusal is said once, and the button is there again', async () => {
    await open(VISIT, { answers: 'lost,ok' })
    const wayBack = () => sidebar().getByRole('button', { name: 'Вернуться к себе' })
    await wayBack().click()
    await until(() => wayBack().isDisabled(), true)
    await until(asked, 'back back', 6000)
    await until(() => wayBack().isEnabled(), true)
    expect(await page.getByText('Не получилось вернуться').count()).toBe(0)
    await context.close()

    await open(VISIT, { answers: 'refused' })
    await wayBack().click()
    await page.locator('[data-slot=title]').getByText('Не получилось вернуться').waitFor()
    await page.locator('[data-slot=description]').getByText('Визит уже закончен').waitFor()
    expect(await asked()).toBe('back')
    await until(() => wayBack().isEnabled(), true)
  })

  test('refused because the session has ended: it is asked for, and no notice offers to try again', async () => {
    const wayBack = () => sidebar().getByRole('button', { name: 'Вернуться к себе' })
    await open(VISIT, { answers: 'unauthorized', over: '' })
    await wayBack().click()
    await until(() => sidebar().getByText('Анна Ким').count(), 0)
    await page.waitForTimeout(300)
    expect([await asked(), await page.getByText('Не получилось вернуться').count()]).toEqual(['back', 0])
    await context.close()

    /* Alive after all: then it is a refusal like any other. */
    await open(VISIT, { answers: 'unauthorized' })
    await wayBack().click()
    await page.locator('[data-slot=title]').getByText('Не получилось вернуться').waitFor()
  })

  test('a finger: the line and «Выйти» are 40 px high at least, open and collapsed', async () => {
    await open(own(), {}, { hasTouch: true })
    const exit = sidebar().getByRole('button', { name: 'Выйти' })
    const line = sidebar().locator('[data-person]')
    expect((await rect(line)).height).toBeGreaterThanOrEqual(40)
    expect([(await rect(exit)).width, (await rect(exit)).height]).toEqual([40, 40])
    expect((await rect(line)).right).toBeLessThanOrEqual((await rect(exit)).left)
    await collapse()
    expect([(await rect(exit)).width, (await rect(exit)).height]).toEqual([40, 40])
    expect((await rect(line)).height).toBe(40)
    expect((await rect(line)).bottom).toBeLessThanOrEqual((await rect(exit)).top)
  })

  test('the header of a phone: the picture alone, as large as a finger needs, and the drawer has the whole line', async () => {
    await open(own(), { page: '' }, { viewport: { width: 390, height: 800 }, hasTouch: true })
    const link = bar().getByRole('link', { name: 'Профиль: Анна Ким' })
    const { width, height } = await rect(link)
    expect([width, height]).toEqual([40, 40])
    expect(await bar().getByText('Анна Ким').count()).toBe(0)
    await page
      .getByRole('button', { name: /sidebar|меню/iu })
      .first()
      .tap()
    await page.getByRole('dialog').getByRole('link', { name: 'Анна Ким' }).tap()
    await page.waitForURL('**/person/own')
  })
})
