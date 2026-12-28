import { defineHandler, readBody } from 'nitro/h3'

import realtime from '../realtime'

export default defineHandler(async (event) => {
  const { person } = (await readBody<{ person: string }>(event))!
  return { isPresent: await realtime.isPresent(person) }
})
