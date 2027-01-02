import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { chromium } from 'playwright-core'

import { keptOver, openTab, reload, startPortal } from './helpers/portal.ts'

/* A portal that takes a part. */
setDefaultTimeout(120_000)

let stop: (() => Promise<void>) | undefined
afterEach(async () => {
  await stop?.()
  stop = undefined
})

async function start(keep: string) {
  const portal = await startPortal({ FIXTURE_KEEP: keep })
  const browser = await chromium.launch()
  stop = async () => {
    await browser.close()
    await portal.stop()
  }
  return (path: string) => openTab(browser, portal.origin + path)
}

describe('`stack.keep`', () => {
  test('`{ forms: false, scroll: false }`: only `useEditForm` and what the project has named', async () => {
    const open = await start('{"forms":false,"scroll":false}')
    const plain = await open('/plain')
    await plain.getByLabel('Название').fill('Заказ')
    expect(await keptOver(plain)).toBe('')

    const scroll = await open('/scroll')
    await scroll.locator('[data-testid="list"]').evaluate((box) => box.scrollTo({ top: 400 }))
    await reload(scroll)
    expect(await scroll.locator('[data-testid="list"]').evaluate((box) => box.scrollTop)).toBe(0)

    const edit = await open('/edit')
    await edit.getByLabel('Имя').fill('Другая')
    await reload(edit)
    expect(await edit.getByLabel('Имя').inputValue()).toBe('Другая')

    const kept = await open('/kept')
    await kept.getByLabel('Ответ').fill('Слова')
    await reload(kept)
    expect(await kept.getByLabel('Ответ').inputValue()).toBe('Слова')
  })

  test('`{ edits: false }`: a form of `useEditForm` is not taken for a plain one', async () => {
    const open = await start('{"edits":false}')
    const edit = await open('/edit')
    await edit.getByLabel('Имя').fill('Другая')
    expect(await keptOver(edit)).toBe('')
    expect(await edit.getByLabel('Имя').inputValue()).toBe('Анна')
  })

  test('`false`: nothing, and the portal builds and works', async () => {
    const open = await start('false')
    const kept = await open('/kept')
    await kept.getByLabel('Ответ').fill('Слова')
    expect(await keptOver(kept)).toBe('')
    expect(await kept.getByLabel('Ответ').inputValue()).toBe('')
  })
})
