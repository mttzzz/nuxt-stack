import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'

export const sql = createPostgresClient({ applicationName: 'my-app' })
