import { expect, it } from 'bun:test'
import { existsSync } from 'node:fs'

import stack from './stack.ts'

it('данные из накатанной базы и тестовые значения вместо настоящих', async () => {
  const response = await fetch(`${stack.host}/api/orders`)
  expect(await response.json()).toEqual({ orders: [{ title: 'первый' }], apiToken: 'dummy' })
  console.log('стенд отвечает')
  while (!existsSync('.tmp/finish')) await Bun.sleep(20)
})
