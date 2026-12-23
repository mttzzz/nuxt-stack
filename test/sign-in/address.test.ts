import { expect, test } from 'bun:test'

import { z } from 'zod'

import { ADDRESS } from '../../src/sign-in/address.ts'

/* Разошлись — форма либо снова пропускает к серверу то, что он отвергнет, либо, хуже, не пускает годный адрес. Перенесите правило zod; лишние для него
   экранирования убраны. */
test('форма и Better Auth проверяют адрес одним правилом', () => {
  expect(ADDRESS.source).toBe(z.regexes.email.source.replaceAll(String.raw`\-`, '-'))
})
