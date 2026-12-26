/* A pod killed between the claim of an answer and the commit: `tell` has written, and the process is gone. The argument is the database URL. */

import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineAbility } from '../../src/access/index.ts'
import { defineVoice } from '../../src/voice/server.ts'

const [, , url = ''] = process.argv

const voice = defineVoice({
  db: drizzle({ client: postgres(url, { prepare: false }) }),
  team: 'Команда портала',
  people: async () => [],
  answers: defineAbility(() => true),
  async tell(tx) {
    await tx.execute(sql`insert into tells (person, title, text, path) values ('anna', 'lost', 'lost', '/')`)
    process.kill(process.pid, 'SIGKILL')
    await Promise.withResolvers<void>().promise
  },
})
await voice.tick()
