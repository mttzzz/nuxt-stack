import { expect, test } from 'bun:test'

import { z } from 'zod'

import { ADDRESS } from '../../src/sign-in/address.ts'

/* If they diverge, the form either again lets through to the server what it will reject or, worse, blocks a valid address. Carry over the zod rule;
   escapes it does not need are removed. */
test('форма и Better Auth проверяют адрес одним правилом', () => {
  expect(ADDRESS.source).toBe(z.regexes.email.source.replaceAll(String.raw`\-`, '-'))
})
