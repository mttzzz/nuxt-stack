import { defineHandler } from 'nitro/h3'

import { db, insertOrder, readOrder, replayOperation, runOnce } from '../utils/db'

export default defineHandler(async (event) => {
  const ready = await replayOperation(event, { userId: 'u1', reply: readOrder })
  if (ready !== undefined) return ready
  const file = (await event.req.formData()).get('file')
  return runOnce(event, {
    userId: 'u1',
    run: () => insertOrder(db, file instanceof File ? `${file.name}:${file.size}` : 'без файла'),
    reply: readOrder,
  })
})
