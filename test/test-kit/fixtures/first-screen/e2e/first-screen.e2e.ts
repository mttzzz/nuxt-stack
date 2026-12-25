import { firstScreenTest } from '@mttzzz/nuxt-stack/test/e2e'

import { stand } from '../fixtures'
import { pages } from '../pages'

firstScreenTest(stand, './first-screen.json', pages)
