/* A pod that dies while it is telling: says so, and waits for the kill. */
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { createChanges } from '../../src/realtime/changes/index.ts'
import { tables } from './changes-tables.ts'

const client = postgres(process.argv[2] ?? '', { max: 2, prepare: false })
createChanges({
  tables,
  db: drizzle({ client }),
  publish: (messages) => {
    process.stdout.write(`${JSON.stringify(messages)}\n`)
    return new Promise(() => {})
  },
}).start()
