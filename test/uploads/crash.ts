/* A clean-up killed halfway: the object of the first file is erased while its row is still there, the second one has been reached but its object
   is in place. Arguments: the database URL and the folder of the files. */

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { createUploads } from '../../src/uploads/index.ts'
import { fileRule } from '../../src/uploads/rules.ts'
import { openStorage } from './kit.ts'

const [, , url = '', root = ''] = process.argv
const storage = openStorage()
const erased = Promise.withResolvers<void>()
let calls = 0

const { collect } = createUploads({
  db: drizzle({ client: postgres(url, { prepare: false }) }),
  storage: {
    ...storage,
    async delete(key) {
      calls += 1
      if (calls === 1) {
        await storage.delete(key)
        erased.resolve()
        await Promise.withResolvers<void>().promise
      }
      await erased.promise
      process.kill(process.pid, 'SIGKILL')
    },
  },
  purposes: { contract: { rule: fileRule({ maxMb: 1 }), folder: (deal) => `${root}/deals/${deal}/files` } },
})
await collect()
