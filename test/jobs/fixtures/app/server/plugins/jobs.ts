import { z } from 'zod'

import { jobs } from '../utils/jobs'

/* A handler that sends the next job near the end of its work: the signal arrives before that. */
export default jobs.plugin(() => {
  void jobs.work('outer', z.object({}), async () => {
    process.stdout.write('обработчик начат\n')
    await Bun.sleep(1_500)
    await jobs.send('inner', { from: 'обработчик' })
  })
})
