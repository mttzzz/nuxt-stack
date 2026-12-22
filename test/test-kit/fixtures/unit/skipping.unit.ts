/* Привычный в проектах пропуск: «нет базы — не гоняем». С allowDatabase пропуска не получается. */
import { describe, expect, test } from 'bun:test'

import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'

const url: string | undefined = allowDatabase()

describe.skipIf(url === undefined)('тесты с базой', () => {
  test('идут', () => expect(url).toBeDefined())
})
