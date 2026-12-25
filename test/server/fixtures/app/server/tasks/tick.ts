import { defineTask } from 'nitro/task'

import { pool } from '../pool'

/* A task started before the signal must finish with the pool open. */
export default defineTask({
  async run() {
    process.stdout.write('tick start\n')
    await Bun.sleep(1_000)
    process.stdout.write(`tick done, pool ${pool.open ? 'open' : 'closed'}\n`)
    return {}
  },
})
