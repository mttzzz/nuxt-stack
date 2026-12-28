import { defineTestStack } from '@mttzzz/nuxt-stack/test/stack'

export default defineTestStack({
  port: Number(process.env.FIXTURE_PORT),
  dbBase: 'inspect_live',
  migrate: ['bun', 'migrate.ts'],
  buildInputs: ['schema.sql'],
})
