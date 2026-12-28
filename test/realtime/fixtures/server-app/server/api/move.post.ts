import { defineHandler, readBody } from 'nitro/h3'

import realtime from '../realtime'

export default defineHandler(async (event) => {
  const { person, circles } = (await readBody<{ person: string; circles: Parameters<typeof realtime.move>[1] }>(event))!
  await realtime.move(person, circles)
  return { ok: true }
})
