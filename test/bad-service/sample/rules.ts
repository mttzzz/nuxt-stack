/* `badServiceRules` on warehouse clients, as a project calls it. Not `.test.ts`: the broken ones must go red; rules.test.ts runs them. */
import { describe } from 'bun:test'

import { badServiceRules } from '../../../src/test/bad-service/index.ts'
import { BODILESS, BROKEN, HOLDING, MISTAKEN, WHOLE } from './clients.ts'

for (const [name, kit] of Object.entries(HOLDING)) badServiceRules(name, kit)

describe.concurrent('склад', () => {
  for (const [name, kit] of Object.entries({ ...WHOLE, ...BODILESS, ...BROKEN, ...MISTAKEN })) {
    badServiceRules(name, kit)
  }
})
