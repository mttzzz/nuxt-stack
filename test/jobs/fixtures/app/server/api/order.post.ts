import { defineHandler } from 'nitro/h3'

import { jobs } from '../utils/jobs'

/* A request that sends a job when the bus is already stopped: the shutdown waits for it
   longer than for the handler. */
export default defineHandler(async () => {
  process.stdout.write('запрос начат\n')
  await Bun.sleep(3_000)
  return { id: await jobs.send('inner', { from: 'запрос' }) }
})
