import { z } from 'zod'

import { jobs } from '../utils/jobs'

/* Обработчик, который ставит следующую задачу под конец работы: сигнал застаёт его раньше. */
export default jobs.plugin(() => {
  void jobs.work('outer', z.object({}), async () => {
    process.stdout.write('обработчик начат\n')
    await Bun.sleep(1_500)
    await jobs.send('inner', { from: 'обработчик' })
  })
})
