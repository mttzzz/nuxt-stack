import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'

/* As in the projects: with no address it throws on import. The first query would connect, and there is none here. */
export const client = createPostgresClient({ applicationName: 'fixture' })
