/* `badServiceRules` на клиентах склада — так его зовёт проект. Не `.test.ts`: поломанные обязаны покраснеть, и запускает их rules.test.ts. */
import { describe } from 'bun:test'

import { badServiceRules } from '../../../src/test/bad-service/index.ts'
import { BODILESS, BROKEN, HOLDING, MISTAKEN, WHOLE } from './clients.ts'

for (const [name, kit] of Object.entries(HOLDING)) badServiceRules(name, kit)

describe.concurrent('склад', () => {
  for (const [name, kit] of Object.entries({ ...WHOLE, ...BODILESS, ...BROKEN, ...MISTAKEN })) {
    badServiceRules(name, kit)
  }
})
