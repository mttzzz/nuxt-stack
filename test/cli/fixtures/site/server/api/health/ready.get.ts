import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

export default defineReadiness({ database: () => process.env.FIXTURE_FLAWS?.includes('no-database') !== true })
