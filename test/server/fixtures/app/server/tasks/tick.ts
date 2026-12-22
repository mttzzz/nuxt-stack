import { defineTask } from 'nitro/task'

import { pool } from '../pool'

/* Начатая до сигнала обязана закончиться с открытым пулом. */
export default defineTask({
  async run() {
    process.stdout.write('tick start\n')
    await Bun.sleep(1_000)
    process.stdout.write(`tick done, pool ${pool.open ? 'open' : 'closed'}\n`)
    return {}
  },
})
