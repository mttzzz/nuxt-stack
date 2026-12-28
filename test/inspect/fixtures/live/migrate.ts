import { realtimeSchema } from '@mttzzz/nuxt-stack/realtime/changes/migrate'
import postgres from 'postgres'

import { tables } from './server/realtime-tables'

const client = postgres(process.env.POSTGRES_URL!, { max: 1, onnotice: () => {} })
await client.unsafe(await Bun.file('schema.sql').text())
await realtimeSchema({ tables }).run(client, () => {})
await client.end()
