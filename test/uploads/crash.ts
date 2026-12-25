/* Уборка, которую убили на полпути: файл уже стёрт, строка ещё есть. Аргументы — адрес базы и каталог файлов. */

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { createUploads } from '../../src/uploads/index.ts'
import { fileRule } from '../../src/uploads/rules.ts'
import { openStorage } from './kit.ts'

const [, , url = '', root = ''] = process.argv
const storage = openStorage()
let deleted = 0

const { collect } = createUploads({
  db: drizzle({ client: postgres(url, { prepare: false }) }),
  storage: {
    ...storage,
    async delete(key) {
      await storage.delete(key)
      deleted += 1
      if (deleted === 3) process.kill(process.pid, 'SIGKILL')
    },
  },
  purposes: { contract: { rule: fileRule({ maxMb: 1 }), folder: (deal) => `${root}/${deal}/files` } },
})
await collect()
