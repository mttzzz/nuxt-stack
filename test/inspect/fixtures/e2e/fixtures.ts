import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'

export const test = standTest(base)
