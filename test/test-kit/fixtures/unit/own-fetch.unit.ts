/* Тесты, которые подменяют fetch сами. */
import { expect, spyOn, test } from 'bun:test'

const guarded = globalThis.fetch

test('присваиванием', async () => {
  globalThis.fetch = Object.assign(async () => new Response('двойник'), { preconnect: () => {} })
  try {
    expect(await (await fetch('https://api.example.com/')).text()).toBe('двойник')
  } finally {
    globalThis.fetch = guarded
  }
})

test('через spyOn', async () => {
  const spy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('шпион'))
  expect(await (await fetch('https://api.example.com/')).text()).toBe('шпион')
  spy.mockRestore()
  expect(globalThis.fetch).toBe(guarded)
})
