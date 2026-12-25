/* The numbers are the same as for the project with `standTest`. */
import { firstScreenTest } from '@mttzzz/nuxt-stack/test/e2e'

import { plain } from '../fixtures'
import { pages } from '../pages'

firstScreenTest(plain, './first-screen.json', pages)
