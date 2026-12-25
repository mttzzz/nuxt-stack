import { definePlugin } from 'nitro'

import { client } from '../utils/db'

export default definePlugin(() => {
  process.stdout.write(`пул на ${client.options.max}\n`)
})
