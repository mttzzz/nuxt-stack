import { defineTestStack } from '@mttzzz/nuxt-stack/test/stack'

export default defineTestStack({
  port: Number(process.env.FIXTURE_PORT),
  dbBase: 'my_app_test',
  migrate: ['bun', 'scripts/migrate.ts'],
})
