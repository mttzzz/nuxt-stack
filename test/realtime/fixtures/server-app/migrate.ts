import { realtimeSchema } from '@mttzzz/nuxt-stack/realtime/changes/migrate'
import postgres from 'postgres'

import { tables } from './server/realtime-tables'

/* What `scripts/migrate-prod.ts` of a project does. */
const client = postgres(process.env.POSTGRES_URL!, { max: 1, onnotice: () => {} })
await realtimeSchema({ tables }).run(client, () => {})
await client.end()
