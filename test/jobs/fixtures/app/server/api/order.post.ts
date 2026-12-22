import { defineHandler } from 'nitro/h3'

import { jobs } from '../utils/jobs'

/* Запрос, который ставит задачу, когда шина уже остановлена: выключение ждёт его дольше, чем обработчика. */
export default defineHandler(async () => {
  process.stdout.write('запрос начат\n')
  await Bun.sleep(3_000)
  return { id: await jobs.send('inner', { from: 'запрос' }) }
})
