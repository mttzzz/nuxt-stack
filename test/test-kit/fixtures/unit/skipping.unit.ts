/* The skip that is customary in projects: "no database, so we don't run it". With
   allowDatabase there is no skipping. */
import { describe, expect, test } from 'bun:test'

import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'

const url: string | undefined = allowDatabase()

describe.skipIf(url === undefined)('тесты с базой', () => {
  test('идут', () => expect(url).toBeDefined())
})
